#!/usr/bin/env node
// Verifica en cadena lo que publica el documento de reglas de FASTO:
// saldos de las cuatro canastas y de la owner, suma exacta del supply,
// owner() del contrato y estado de pausa. Solo lectura, sin clave privada.
//
// Desde la apertura del fondo (16-oct-2026) la canasta Liquidez ya no está toda en su
// billetera: parte está dentro del par de SunSwap (y Liquidez tiene los recibos LP) y parte
// la compraron terceros en ese par. Por eso la canasta se revisa por desglose:
// billetera + su parte del fondo + en circulación = 10,000,000. La Reserva puede crecer
// (ahí se guardan las recompras del 2%) pero nunca bajar sin aviso de 30 días.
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
// Par FASTO/USDT de SunSwap V2, abierto el 16-oct-2026 desde Liquidez.
const PAR = 'TKgfBeVu4JczRPBjAn4FwLr2zWCu23G2xQ';
const OWNER = { nombre: 'Owner (admin)', direccion: 'TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD', esperado: 0n };

const pausa = (ms) => new Promise((res) => setTimeout(res, ms));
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

async function llamadaConstante(selector, parametro = '', contrato = CONTRATO) {
  let r;
  for (let i = 0; i < 5; i++) {
    r = await fetch(`${API}/wallet/triggerconstantcontract`, {
      method: 'POST', headers: HEADERS,
      body: JSON.stringify({ owner_address: CONTRATO, contract_address: contrato, function_selector: selector, parameter: parametro, visible: true }),
    });
    if (r.status !== 429) break;
    await pausa(1500 * (i + 1));
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${selector}`);
  const j = await r.json();
  if (!j.constant_result || !j.constant_result[0]) throw new Error(`sin resultado en ${selector}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.constant_result[0];
}

const aEntero = (hex) => BigInt('0x' + hex);
const aTokens = (raw) => raw / (10n ** DECIMALES);
const fmt = (n) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const paramDir = (direccion) => base58AHex(direccion).slice(2).padStart(64, '0'); // 20 bytes alineados a 32
async function saldoRaw(direccion, contrato = CONTRATO) {
  return aEntero(await llamadaConstante('balanceOf(address)', paramDir(direccion), contrato));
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
  const raw = {};
  for (const c of [...CANASTAS, OWNER]) {
    await pausa(300);
    raw[c.nombre] = await saldoRaw(c.direccion);
    const s = aTokens(raw[c.nombre]);
    const pct = supply > 0n ? Number((s * 10000n) / supply) / 100 : 0;
    console.log(`  ${c.nombre.padEnd(14)} ${c.direccion}  ${fmt(s).padStart(12)}  ${String(pct).padStart(5)}%`);
  }

  // Parte de Liquidez dentro del fondo: reservas de FASTO del par × (LP de Liquidez / LP total).
  const LIQ = CANASTAS.find((c) => c.nombre === 'Liquidez');
  const token0 = (await llamadaConstante('token0()', '', PAR)).slice(24);
  const reservas = await llamadaConstante('getReserves()', '', PAR);
  const reservaFasto = aEntero(token0 === base58AHex(CONTRATO).slice(2) ? reservas.slice(0, 64) : reservas.slice(64, 128));
  const lpLiq = await saldoRaw(LIQ.direccion, PAR);
  await pausa(300);
  const lpTotal = aEntero(await llamadaConstante('totalSupply()', '', PAR));
  const enFondo = lpTotal > 0n ? (reservaFasto * lpLiq) / lpTotal : 0n;
  const reservaExtra = raw.Reserva - CANASTAS.find((c) => c.nombre === 'Reserva').esperado * 10n ** DECIMALES;
  // Lo que salió de la canasta Liquidez hacia el público (compras netas en el par),
  // descontando lo que haya vuelto a la Reserva por recompras.
  const esperadoLiq = LIQ.esperado * 10n ** DECIMALES;
  const circulacion = esperadoLiq - raw.Liquidez - enFondo - (reservaExtra > 0n ? reservaExtra : 0n);
  const pctLp = lpTotal > 0n ? Number((lpLiq * 10000n) / lpTotal) / 100 : 0;

  console.log(`\nDesglose de la canasta Liquidez (${fmt(LIQ.esperado)})`);
  console.log(`  En la billetera                ${fmt(aTokens(raw.Liquidez)).padStart(12)}`);
  console.log(`  Su parte dentro del fondo      ${fmt(aTokens(enFondo)).padStart(12)}   (${pctLp}% de los recibos LP)`);
  if (reservaExtra > 0n) console.log(`  Recomprado y guardado en Reserva ${fmt(aTokens(reservaExtra)).padStart(10)}`);
  console.log(`  En manos del público           ${fmt(aTokens(circulacion)).padStart(12)}   (compras netas en el fondo)`);

  console.log('\nComprobaciones');
  ok(supply === SUPPLY_ESPERADO, `totalSupply = ${fmt(supply)} (esperado ${fmt(SUPPLY_ESPERADO)})`);
  for (const nombre of ['Fundador', 'Comunidad']) {
    const c = CANASTAS.find((x) => x.nombre === nombre);
    ok(aTokens(raw[nombre]) === c.esperado, `${nombre} = ${fmt(aTokens(raw[nombre]))} (publicado ${fmt(c.esperado)}, sin liberaciones todavía)`);
  }
  ok(reservaExtra >= 0n, `Reserva ≥ 30,000,000 (hay ${fmt(aTokens(raw.Reserva))}${reservaExtra > 0n ? '; el excedente son recompras' : ''})`);
  ok(raw[OWNER.nombre] === 0n, `Owner con 0 FASTO`);
  ok(pctLp >= 99, `los recibos LP del fondo están en Liquidez (${pctLp}%)`);
  ok(circulacion >= 0n, 'billetera + fondo + público + recompras = canasta Liquidez');
  ok(ownerHex === base58AHex(OWNER.direccion).slice(2), `owner() = ${OWNER.direccion}`);
  ok(!pausado, `paused() = ${pausado}`);

  console.log(fallos ? `\n${fallos} discrepancia(s). Lo publicado NO coincide con la cadena.` : '\nTodo coincide con lo publicado.');
  process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error('Error:', e.message); process.exit(2); });
