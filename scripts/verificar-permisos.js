#!/usr/bin/env node
// Verifica en cadena quién controla las billeteras clave de FASTO (permisos de cuenta de TRON).
// Solo lectura, sin clave privada. Pensado para la sesión de "tres llaves" (multisig 2-de-3):
//
//   node scripts/verificar-permisos.js                 → estado actual de Owner y Liquidez
//   node scripts/verificar-permisos.js A B C           → además comprueba que las dos billeteras
//                                                         quedaron en 2-de-3 exactamente con A, B y C
//   BILLETERAS=owner node scripts/verificar-permisos.js A B C   → solo la administradora
//
// Qué se exige para dar por buena una billetera en 2-de-3:
//   - owner_permission: umbral 2, exactamente las llaves A, B y C, cada una con peso 1
//   - active_permission: una sola, umbral 2, las mismas tres llaves con peso 1, y con las
//     operaciones que FASTO necesita habilitadas (llamar contratos → pausa, approve, liquidez;
//     enviar TRX)
//   - la llave original de la billetera ya no aparece (si apareciera con peso ≥ 2 seguiría
//     pudiendo firmar sola)
//
// Usa el endpoint público de TronGrid (o TRONGRID_API_KEY si está definida).

const API = process.env.TRONGRID_URL || 'https://api.trongrid.io';
const HEADERS = { 'Content-Type': 'application/json', ...(process.env.TRONGRID_API_KEY ? { 'TRON-PRO-API-KEY': process.env.TRONGRID_API_KEY } : {}) };

const BILLETERAS = {
  owner: { nombre: 'Administradora (owner del contrato)', direccion: 'TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD' },
  liquidez: { nombre: 'Liquidez (recibos LP del fondo)', direccion: 'THPHJo9PShhNGL1Za5u7KtZBGprA58ZYpM' },
};
// Tipos de contrato de TRON que la operación diaria necesita en el permiso activo.
// (Cambiar permisos, tipo 46, lo firma siempre el permiso de dueño, no el activo.)
const OPERACIONES = { 1: 'enviar TRX', 31: 'llamar contratos (pausa, approve, liquidez)' };

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function cuenta(direccion) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${API}/wallet/getaccount`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ address: direccion, visible: true }) });
    if (r.status === 429) { await pausa(1500 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status} en getaccount ${direccion}`);
    return r.json();
  }
  throw new Error('TronGrid no respondió (429)');
}
const ALFABETO = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
// Base58Check completo (prefijo 41 + checksum doble SHA-256): una letra mal copiada se detecta aquí.
function direccionValida(d) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(d)) return false;
  let n = 0n; for (const c of d) n = n * 58n + BigInt(ALFABETO.indexOf(c));
  const hex = n.toString(16).padStart(50, '0');
  if (!hex.startsWith('41')) return false;
  const sha = (b) => require('crypto').createHash('sha256').update(b).digest();
  return sha(sha(Buffer.from(hex.slice(0, 42), 'hex'))).subarray(0, 4).toString('hex') === hex.slice(42);
}
const operacionHabilitada = (hex, tipo) => {
  if (!hex) return true; // sin campo = todas (permiso por omisión)
  const byte = parseInt(hex.slice(Math.floor(tipo / 8) * 2, Math.floor(tipo / 8) * 2 + 2), 16);
  return ((byte >> (tipo % 8)) & 1) === 1;
};
const llaves = (p) => (p?.keys || []).map((k) => `${k.address} (peso ${k.weight})`).join('\n                 ');

(async () => {
  const esperadas = process.argv.slice(2);
  if (esperadas.length && esperadas.length !== 3) { console.error('Pasa exactamente tres direcciones: A B C'); process.exit(2); }
  for (const d of esperadas) if (!direccionValida(d)) { console.error(`Dirección inválida: ${d}`); process.exit(2); }
  if (new Set(esperadas).size !== esperadas.length) { console.error('Las tres llaves deben ser distintas'); process.exit(2); }
  const cuales = (process.env.BILLETERAS || 'owner,liquidez').split(',');

  console.log(`FASTO — permisos de las billeteras clave · ${new Date().toISOString()}`);
  if (esperadas.length) console.log(`Llaves esperadas (2-de-3):\n  A ${esperadas[0]}\n  B ${esperadas[1]}\n  C ${esperadas[2]}`);

  let fallos = 0;
  const ok = (cond, msg) => { console.log(`  [${cond ? 'OK' : 'FALLA'}] ${msg}`); if (!cond) fallos++; };

  for (const clave of cuales) {
    const b = BILLETERAS[clave];
    if (!b) { console.error(`Billetera desconocida: ${clave}`); process.exit(2); }
    const c = await cuenta(b.direccion);
    const own = c.owner_permission;
    const act = c.active_permission || [];
    console.log(`\n${b.nombre}\n  ${b.direccion} · ${(c.balance || 0) / 1e6} TRX`);
    if (!own) {
      console.log('  Permisos por omisión: la billetera se controla con su propia llave (1-de-1).');
    } else {
      console.log(`  Dueño:   umbral ${own.threshold} · ${llaves(own)}`);
      act.forEach((a, i) => console.log(`  Activo${act.length > 1 ? ` #${i + 1}` : ''}: umbral ${a.threshold} · ${llaves(a)}`));
    }

    const unaSola = !own || (own.keys.length === 1 && own.threshold === 1);
    if (!esperadas.length) {
      console.log(unaSola ? '  → Hoy: UNA sola llave controla esta billetera.' : '  → Tiene permisos compartidos; corre el script con A B C para validarlos.');
      continue;
    }

    const exactas = (p) => p && p.threshold === 2 && p.keys.length === 3 &&
      esperadas.every((e) => p.keys.some((k) => k.address === e && Number(k.weight) === 1));
    ok(exactas(own), 'Dueño: umbral 2 con exactamente A, B y C (peso 1 cada una)');
    ok(act.length === 1, `un solo permiso activo (hay ${act.length})`);
    ok(act.length >= 1 && exactas(act[0]), 'Activo: umbral 2 con exactamente A, B y C (peso 1 cada una)');
    for (const [tipo, nombre] of Object.entries(OPERACIONES)) {
      ok(act.length >= 1 && operacionHabilitada(act[0].operations, Number(tipo)), `Activo permite ${nombre}`);
    }
    const original = [own, ...act].some((p) => p?.keys?.some((k) => k.address === b.direccion));
    ok(!original, 'la llave original de la billetera ya no está en los permisos');
  }

  if (esperadas.length) console.log(fallos ? `\n${fallos} comprobación(es) con FALLA. No seguir hasta entenderlas.` : '\nTodo en orden: 2-de-3 con las llaves esperadas.');
  process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error('Error:', e.message); process.exit(2); });
