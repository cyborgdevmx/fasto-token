#!/usr/bin/env node
// Verifica en cadena lo que publica el documento de reglas de FASTO:
// saldos de las cuatro canastas y de la owner, suma exacta del supply,
// owner() del contrato y estado de pausa. Solo lectura, sin clave privada.
//
//   node scripts/verificar-saldos.js
//
// Usa el endpoint público de TronGrid. Si devuelve 429 (límite de peticiones),
// esperar un momento y volver a correr, o definir TRONGRID_API_KEY en el entorno.

const CONTRATO = 'TTV1d8yqbu4yRgd4mrc7oZvAG8NiEpSkkg';
const DECIMALES = 18n;
const SUPPLY_ESPERADO = 100_000_000n;

// Lo publicado en el documento de reglas (sección 4). Si esto cambia, cambia el documento.
const CANASTAS = [
  { nombre: 'Fundador',  direccion: 'TMjcetddsSofvfDyuQ6Ys2er2GXvXCmEtR', esperado: 20_000_000n },
  { nombre: 'Reserva',   direccion: 'TJ9cPFpV1Vz9m61Cie6bMC9DGHM8FqWygL', esperado: 30_000_000n },
  { nombre: 'Comunidad', direccion: 'TCQhKL1MxtHQxxAEeXC2qEq8DyrJ2ub3kw', esperado: 40_000_000n },
  { nombre: 'Liquidez',  direccion: 'THPHJo9PShhNGL1Za5u7KtZBGprA58ZYpM', esperado: 10_000_000n },
];
const OWNER = { nombre: 'Owner (admin)', direccion: 'TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD', esperado: 0n };

const API = process.env.TRONGRID_URL || 'https://api.trongrid.io';
const HEADERS = { 'Content-Type': 'application/json', ...(process.env.TRONGRID_API_KEY ? { 'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY } : {}) };

// ---- Base58Check → hex (41 + 20 bytes), sin dependencias ----
const ALFABETO = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58AHex(direccion) {
  let n = 0n;
  for (const c of direccion) {
    const i = ALFABETO.indexOf(c);
    if (i < 0) throw new Error(`carácter inválido en dirección: ${c}`);
    n = n * 58n + BigInt(i);
  }
  const hex = n.toString(16).padStart(50, '0'); // 25 bytes: 41 + 20 + 4 checksum
  return hex.slice(0, 42);
}

async function llamadaConstante(selector, parametro = '') {
  const r = await fetch(`${API}/wallet/triggerconstantcontract`, {
    method: 'POST', headers: HEADERS,
    body: JSON.stringify({ owner_address: CONTRATO, contract_address: CONTRATO, function_selector: selector, parameter: parametro, visible: true }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${selector}`);
  const j = await r.json();
  if (!j.constant_result || !j.constant_result[0]) throw new Error(`sin resultado en ${selector}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.constant_result[0];
}

const aEntero = (hex) => BigInt('0x' + hex);
const aTokens = (raw) => raw / (10n ** DECIMALES);
const fmt = (n) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const pausa = (ms) => new Promise((res) => setTimeout(res, ms));

async function saldo(direccion) {
  const param = base58AHex(direccion).slice(2).padStart(64, '0'); // 20 bytes alineados a 32
  return aTokens(aEntero(await llamadaConstante('balanceOf(address)', param)));
}

(async () => {
  console.log(`FASTO — verificación en cadena · ${new Date().toISOString()}`);
  console.log(`Contrato: ${CONTRATO}\n`);

  let fallos = 0;
  const ok = (cond, msg) => { console.log(`  [${cond ? 'OK' : 'FALLA'}] ${msg}`); if (!cond) fallos++; };

  const supply = aTokens(aEntero(await llamadaConstante('totalSupply()')));
  await pausa(300);
  const ownerHex = (await llamadaConstante('owner()')).slice(24);
  await pausa(300);
  const pausado = aEntero(await llamadaConstante('paused()')) !== 0n;

  console.log('Saldos');
  let suma = 0n;
  for (const c of [...CANASTAS, OWNER]) {
    await pausa(300);
    const s = await saldo(c.direccion);
    if (c !== OWNER) suma += s;
    const pct = supply > 0n ? Number((s * 10000n) / supply) / 100 : 0;
    console.log(`  ${c.nombre.padEnd(14)} ${c.direccion}  ${fmt(s).padStart(12)}  ${String(pct).padStart(5)}%${s === c.esperado ? '' : `   ← esperado ${fmt(c.esperado)}`}`);
    if (s !== c.esperado) fallos++;
  }

  console.log('\nComprobaciones');
  ok(supply === SUPPLY_ESPERADO, `totalSupply = ${fmt(supply)} (esperado ${fmt(SUPPLY_ESPERADO)})`);
  ok(suma === supply, `suma de canastas = ${fmt(suma)} = totalSupply`);
  ok(ownerHex === base58AHex(OWNER.direccion).slice(2), `owner() = ${OWNER.direccion}`);
  ok(!pausado, `paused() = ${pausado}`);

  console.log(fallos ? `\n${fallos} discrepancia(s). Lo publicado NO coincide con la cadena.` : '\nTodo coincide con lo publicado.');
  process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error('Error:', e.message); process.exit(2); });
