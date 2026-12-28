// Cuenta de Hotmart ficticia para desarrollo y pruebas (PAYMENTS_FAKE=1). Mismo contrato que hotmartApi.js, sin red.
// `state` se puede cambiar desde las pruebas; las claves que empiezan con «rechazada» simulan credenciales inválidas.
const { HotmartApiError } = require('./hotmartApi');

const initial = () => ({ revoked: false, unavailable: false, products: [], offers: {}, sales: [] });
let state = initial();
const reset = (values = {}) => { state = { ...initial(), ...values }; return state; };
const check = () => {
  if (state.unavailable) throw new HotmartApiError(503, 'hotmart_api_unavailable', { retryable: true });
  if (state.revoked) throw new HotmartApiError(409, 'hotmart_api_credentials_rejected', { rejected: true });
};

async function authorize({ clientId }) {
  check();
  if (clientId.startsWith('rechazada')) throw new HotmartApiError(409, 'hotmart_api_credentials_rejected', { rejected: true });
  return { accessToken: 'token-ficticio', expiresAt: Date.now() + 172799e3 };
}
const query = fn => async (getToken, ...args) => { await getToken({ renew: false }); check(); return fn(...args); };
const me = query(() => ({ id: 1, name: 'Cuenta ficticia', email: 'productora@fake.invalid' }));
const product = query(id => state.products.find(item => String(item.id) === String(id)) || null);
const offers = query(ucode => state.offers[ucode] || []);
const sales = query(filters => state.sales.filter(sale =>
  (!filters?.product_id || String(sale.product?.id) === String(filters.product_id)) &&
  (!filters?.transaction || sale.purchase?.transaction === filters.transaction)));

module.exports = { reset, authorize, me, product, offers, sales };
