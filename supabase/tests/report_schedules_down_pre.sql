-- Before the rollback test: a schedule that has run (a queued report in the LINE queue, the job armed), so the rollback has something to remove.
insert into public.report_schedules (name, frequency, hour, sections, send_line) values ('rollback test', 'daily', 8, array['sales'], true);
select public.report_send((select id from public.report_schedules where name = 'rollback test'), 'manual', now());
