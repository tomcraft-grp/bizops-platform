// REAL concurrency checks of Get Reward (migration 20261203120000_get_reward.sql) on the local throw-away PostgreSQL. Never touches the Supabase project.
//   node scripts/local-pg/get-reward-concurrency.mjs
// Every statement runs on its own connection (its own backend process), all released at the same instant behind an advisory-lock gate, so real PostgreSQL locks decide.
//   C1  T6: 8 customers race for the LAST item           -> exactly one wins, the others get OUT_OF_STOCK, stock never above its total
//   C2  T5: one customer, 10 parallel calls, SAME key     -> one redemption, one ledger row, the other 9 are replays of it
//   C3  one customer, 10 parallel calls, DIFFERENT keys, points for 3 -> exactly 3 succeed, balance exactly 0
//   C4  a redemption racing a transfer of the same points -> exactly one goes through, available never below zero
//   C5  10 staff cancel the same redemption at once        -> one refund row, stock restored once, no error
//   C6  a redemption racing "reduce the stock below that"  -> exactly one wins, each refusal has its own code, used <= total
//   C7  redemptions racing the earning settle of the same customer -> no deadlock, settle never reverses a redemption
import { withRunDb, ok, msg, check } from './concurrency-lib.mjs';

await withRunDb({}, async (db) => {
  const one = async (sql, params) => (await db.query(sql, params))[0];
  const users = (await db.query(`select id from public.profiles where role = 'USER' and status = 'active' order by created_at limit 4`)).map((r) => r.id);
  const S = (await one(`select id from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1`)).id;
  check('fixtures: a Super Admin and 4 customers', !!S && users.length >= 4, `${users.length} users`);
  await db.query(`update public.rw_settings set enabled = true; update public.rw_redeem_settings set enabled = true; update public.rw_transfer_settings set transfers_enabled = true`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: S, role: 'authenticated' })]);   // the admin session acts as the Super Admin
  const give = (p, n) => db.query(`insert into public.rw_points_ledger (profile_id, points, kind, source_key, note) values ($1, $2, 'adjust', 'adjust', 'conc seed')`, [p, n]);
  const bal = async (p) => (await one(`select public.rw_points_balance($1) b`, [p])).b;
  const setTo = async (p, n) => { const d = n - (await bal(p)); if (d !== 0) await give(p, d); };   // an adjust row may be negative: the test sets an exact starting balance
  const mk = async (o) => (await one(`select public.rw_admin_save_reward(null, $1::jsonb) r`, [JSON.stringify({ status: 'active', ...o })])).r;
  const redeem = (rid, key, pts) => `select public.rw_reward_redeem('${rid}', '${key}', ${pts}) r`;
  let gateN = 77000;
  /** each entry on its own connection acting as `as`, all released together; resolves like Promise.allSettled (+ the rows). */
  async function race(entries) {
    const conns = [];
    for (const e of entries) conns.push((await db.connect(1, { as: e.as }))[0]);
    const key = ++gateN;
    await db.query('select pg_advisory_lock($1)', [key]);
    const runs = conns.map((c, i) => c.query(`select pg_advisory_lock_shared(${key}); ${entries[i].sql}`)
      .then((r) => ({ status: 'fulfilled', value: (Array.isArray(r) ? r[r.length - 1] : r).rows }), (e) => ({ status: 'rejected', reason: e })));
    for (let i = 0; i < 400; i++) {
      const w = await one(`select count(*)::int n from pg_locks where locktype = 'advisory' and classid = 0 and objid = $1 and not granted`, [key]);
      if (w.n >= entries.length) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await db.query('select pg_advisory_unlock($1)', [key]);
    return Promise.all(runs);
  }
  const only = (rs, re) => rs.filter((r) => !ok(r) && !re.test(msg(r))).map(msg);

  // ---------------------------------------------------------------- C1 the last item
  const racers = users.slice(0, 4);
  for (const u of racers) await setTo(u, 100);
  const last = await mk({ name: 'Last item', points: 10, stock_total: 1 });
  const r1 = await race(racers.map((u, i) => ({ as: u, sql: redeem(last.id, `c1-key-${i}-xxxxxx`, 10) })));
  check('C1 T6: 4 customers at the same instant on the last item: exactly one wins', r1.filter(ok).length === 1, `wins ${r1.filter(ok).length}; other errors: ${only(r1, /OUT_OF_STOCK/).join(' | ')}`);
  check('C1 the other 3 are told it is sold out (no other error)', r1.filter((r) => /OUT_OF_STOCK/.test(msg(r))).length === 3);
  const st1 = await one(`select stock_total, stock_used from public.rw_reward_items where id = $1`, [last.id]);
  check('C1 stock 1 of 1 used, never more', st1.stock_used === 1 && st1.stock_total === 1, JSON.stringify(st1));
  check('C1 one redemption, one redeem row, and only the winner paid', (await one(`select count(*)::int n from public.rw_redemptions where reward_id = $1`, [last.id])).n === 1
    && (await Promise.all(racers.map(bal))).filter((b) => b === 90).length === 1 && (await Promise.all(racers.map(bal))).filter((b) => b === 100).length === 3);

  // ---------------------------------------------------------------- C2 the same key x10
  const A = users[0]; await setTo(A, 100);
  const drink = await mk({ name: 'Drink', points: 30 });
  const r2 = await race(Array.from({ length: 10 }, () => ({ as: A, sql: redeem(drink.id, 'c2-same-key-0001', 30) })));
  const ids = new Set(r2.filter(ok).map((r) => r.value[0].r.id));
  check('C2 T5: 10 parallel taps with the same key all answer, with ONE redemption', r2.filter(ok).length === 10 && ids.size === 1, only(r2, /^$/).join(' | '));
  check('C2 exactly 9 of them are replays', r2.filter((r) => ok(r) && r.value[0].r.replay === true).length === 9);
  check('C2 points deducted once (100 -> 70), one ledger row for that key', (await bal(A)) === 70 && (await one(`select count(*)::int n from public.rw_redemptions where profile_id = $1 and idempotency_key = 'c2-same-key-0001'`, [A])).n === 1);

  // ---------------------------------------------------------------- C3 different keys, points for 3
  const B = users[1]; await setTo(B, 90);
  const r3 = await race(Array.from({ length: 10 }, (_, i) => ({ as: B, sql: redeem(drink.id, `c3-key-${i}-xxxxxx`, 30) })));
  check('C3 points for 3: exactly 3 of 10 parallel redemptions succeed', r3.filter(ok).length === 3, `${r3.filter(ok).length} ok; others: ${only(r3, /INSUFFICIENT_POINTS/).join(' | ')}`);
  check('C3 the other 7 are INSUFFICIENT_POINTS', r3.filter((r) => /INSUFFICIENT_POINTS/.test(msg(r))).length === 7);
  check('C3 balance exactly 0, never negative', (await bal(B)) === 0);

  // ---------------------------------------------------------------- C4 a redemption vs a transfer of the same points
  const C = users[2]; const D = users[3]; await setTo(C, 30);
  const codeD = (await race([{ as: D, sql: `select public.rw_transfer_overview() o` }]))[0].value[0].o.member_code.replace('-', '');
  const r4 = await race([{ as: C, sql: redeem(drink.id, 'c4-key-redeem-01', 30) }, { as: C, sql: `select public.rw_transfer_create('${codeD}', 30, 'c4-key-transfer-1', null) t` }]);
  check('C4 30 points, a 30-point redemption and a 30-point transfer at once: exactly one goes through', r4.filter(ok).length === 1, r4.map((r) => (ok(r) ? 'ok' : msg(r))).join(' | '));
  check('C4 the loser is refused for points, nothing else', only(r4, /INSUFFICIENT_POINTS/).length === 0);
  check('C4 available never below zero', (await one(`select public.rw_points_available($1) a`, [C])).a === 0);

  // ---------------------------------------------------------------- C5 10 staff cancel the same redemption
  const E = users[0];
  const mug = await mk({ name: 'Mug', points: 20, stock_total: 5 });
  const d5 = (await race([{ as: E, sql: redeem(mug.id, 'c5-key-redeem-01', 20) }]))[0].value[0].r;
  const balE = await bal(E);
  const r5 = await race(Array.from({ length: 10 }, () => ({ as: S, sql: `select public.rw_admin_set_redemption_status('${d5.id}', 'cancelled', 'race cancel', true) r` })));
  check('C5 10 staff cancel at once: all answer, no error', r5.filter(ok).length === 10, only(r5, /^$/).join(' | '));
  check('C5 exactly one refund row and the points back once', (await one(`select count(*)::int n from public.rw_points_ledger where profile_id = $1 and kind = 'refund'`, [E])).n === 1 && (await bal(E)) === balE + 20);
  check('C5 stock restored once (used 0), one restore move', (await one(`select stock_used from public.rw_reward_items where id = $1`, [mug.id])).stock_used === 0
    && (await one(`select count(*)::int n from public.rw_reward_stock_moves where redemption_id = $1 and kind = 'restore'`, [d5.id])).n === 1);

  // ---------------------------------------------------------------- C6 a redemption vs reducing the stock below it
  const F = users[1]; await setTo(F, 100);
  const cap = await mk({ name: 'Cap', points: 10, stock_total: 2 });
  await race([{ as: F, sql: redeem(cap.id, 'c6-key-first-001', 10) }]);                                     // 1 of 2 used
  const [ra, rb] = await race([{ as: F, sql: redeem(cap.id, 'c6-key-second-01', 10) }, { as: S, sql: `select public.rw_admin_set_reward_stock('${cap.id}', 1, 'recount') r` }]);
  const st6 = await one(`select stock_total, stock_used from public.rw_reward_items where id = $1`, [cap.id]);
  check('C6 a redemption racing "reduce the stock to 1": exactly one wins, the other is refused with its own code', ok(ra) !== ok(rb)
    && (ok(ra) ? /STOCK_BELOW_COMMITTED/.test(msg(rb)) : /OUT_OF_STOCK/.test(msg(ra))), `${ok(ra) ? 'ok' : msg(ra)} | ${ok(rb) ? 'ok' : msg(rb)}`);
  check('C6 used never above the total', st6.stock_used <= st6.stock_total, JSON.stringify(st6));

  // ---------------------------------------------------------------- C7 redemptions vs settle
  const G = users[2]; await setTo(G, 100);
  const tea = await mk({ name: 'Tea', points: 10 });
  const balG = await bal(G);
  const r7 = await race([...Array.from({ length: 4 }, (_, i) => ({ as: G, sql: redeem(tea.id, `c7-key-${i}-xxxxxx`, 10) })), ...Array.from({ length: 4 }, () => ({ as: null, sql: `select public.rw_settle_profile('${G}') s` }))]);
  check('C7 4 redemptions + 4 settles of the same customer at once: no deadlock, no error', r7.every(ok), r7.map((r) => (ok(r) ? 'ok' : msg(r))).join(' | '));
  check('C7 settle left the 4 redemptions alone (balance down by exactly 40)', (await bal(G)) === balG - 40, `${balG} -> ${await bal(G)}`);

  // ---------------------------------------------------------------- the books
  check('Z every redemption has its own redeem row of -points for its customer', (await one(`select bool_and(l.points = -d.points and l.profile_id = d.profile_id) ok from public.rw_redemptions d join public.rw_points_ledger l on l.id = d.redeem_ledger_id`)).ok === true);
  check('Z every reward: used <= total', (await one(`select bool_and(stock_total is null or stock_used <= stock_total) ok from public.rw_reward_items`)).ok === true);
  check('Z nobody below zero', (await one(`select bool_and(public.rw_points_balance(p) >= 0) ok from (select distinct profile_id p from public.rw_redemptions) q`)).ok === true);
});
