// The built-in Home: the storefront every shop starts with (storefront/model.ts). A storefront published from the builder takes its place; both are drawn by StorefrontHome.
import { defaultStorefront } from '../storefront/model';
import { StorefrontHome } from '../storefront/StorefrontHome';
import type { Device } from '../devapp/schema';

const BUILT_IN_HOME = defaultStorefront();
export const ShopHome = ({ device }: { device?: Device }) => <StorefrontHome sf={BUILT_IN_HOME} device={device} />;
