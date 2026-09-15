/**
 * Helper de entorno para la suite del token FASTO.
 *
 * Problema que resuelve
 * ---------------------
 * En una testnet publica (Nile/Shasta) TronBox solo expone la wallet cuya
 * clave privada esta en `.env`: el `accounts` que recibe `contract()` tiene
 * longitud 1. La suite necesita tres actores (owner, userA, userB) para
 * validar transferencias, control de acceso y cambio de ownership.
 *
 * Aqui se derivan dos wallets adicionales de forma DETERMINISTA a partir de
 * la clave del deployer. Al ser siempre las mismas, se fondean una vez y se
 * reutilizan entre corridas, sin gastar TRX de faucet en cada ejecucion.
 *
 * Ademas centraliza dos detalles de operar contra una red real:
 *   - Confirmacion: TRON produce bloques cada ~3 s. Leer el estado justo
 *     despues de enviar una transaccion devuelve el valor viejo.
 *   - Formato de direcciones: las llamadas devuelven hex (41...) mientras que
 *     TronBox entrega base58 (T...). Comparar sin normalizar da falsos fallos.
 */

const crypto = require('crypto');
const TronWebLib = require('tronweb');
const TronWeb = TronWebLib.TronWeb || TronWebLib;

// TRX minimo que debe tener cada wallet auxiliar antes de correr la suite.
// Las llamadas a contrato queman energia; las que revierten tambien.
// Una llamada a contrato ronda los 3-10 TRX de energia en Nile, y userA hace
// media docena. Se fondea con margen pero sin vaciar al deployer, que necesita
// ~162 TRX por cada redespliegue del token.
const MINIMO_TRX = 25;
const FONDEO_TRX = { userA: 60, userB: 30 };

/** Deriva una clave privada estable a partir de la del deployer. */
function derivarClave(claveBase, etiqueta) {
  return crypto
    .createHash('sha256')
    .update(`${claveBase}:fasto:${etiqueta}`)
    .digest('hex');
}

/**
 * Deduce la red a partir del host del nodo, para leer la variable de entorno
 * correcta. La direccion de un contrato solo es valida en su propia red:
 * reutilizar la de Nile corriendo en Shasta daria errores incomprensibles.
 */
function redDe(tronWebGlobal) {
  const host = ((tronWebGlobal.fullNode && tronWebGlobal.fullNode.host) || '')
    .toLowerCase();
  if (host.includes('nile')) return 'NILE';
  if (host.includes('shasta')) return 'SHASTA';
  if (host.includes('127.0.0.1') || host.includes('localhost')) return 'DEV';
  return 'MAINNET';
}

/** Direccion de contrato reutilizable configurada para la red en uso, si hay. */
function direccionReutilizable(tronWebGlobal) {
  const red = redDe(tronWebGlobal);
  if (red === 'MAINNET') return ''; // nunca se reutiliza en produccion
  return (process.env[`FASTO_ADDRESS_${red}`] || '').trim();
}

/** Normaliza cualquier formato de direccion a hex minusculas, para comparar. */
function hex(direccion) {
  if (!direccion) return direccion;
  const s = direccion.toString();
  return (s.startsWith('T') ? TronWeb.address.toHex(s) : s).toLowerCase();
}

/**
 * Espera a que una transaccion entre en un bloque.
 * @param {object} tw   cliente TronWeb
 * @param {string} txid hash devuelto por .send()
 */
async function confirmar(tw, txid, intentos = 45, esperaMs = 2000) {
  for (let i = 0; i < intentos; i++) {
    const info = await tw.trx.getTransactionInfo(txid);
    if (info && info.blockNumber) return info;
    await new Promise((r) => setTimeout(r, esperaMs));
  }
  throw new Error(
    `La transaccion ${txid} no se confirmo tras ${(intentos * esperaMs) / 1000}s`
  );
}

/**
 * Localiza la clave privada del deployer.
 *
 * TronWeb v6 guarda la clave en un campo privado, asi que no puede leerse
 * desde el `tronWeb` que TronBox inyecta. Se recorren las variables
 * PRIVATE_KEY_* del .env y se elige aquella cuya direccion derivada coincide
 * con la cuenta activa. Asi funciona en cualquier red sin hardcodear cual.
 */
function localizarClaveDeployer(tronWebGlobal) {
  require('dotenv').config();

  const esperada = tronWebGlobal.defaultAddress && tronWebGlobal.defaultAddress.base58;
  if (!esperada) {
    throw new Error('tronWeb no tiene defaultAddress: revisa la red y el .env.');
  }

  const candidatas = Object.keys(process.env).filter(
    (k) => k.startsWith('PRIVATE_KEY_') && (process.env[k] || '').length === 64
  );

  for (const nombre of candidatas) {
    const clave = process.env[nombre];
    try {
      if (TronWeb.address.fromPrivateKey(clave) === esperada) return clave;
    } catch (_) {
      // clave mal formada: se ignora y se sigue con la siguiente
    }
  }

  throw new Error(
    `Ninguna PRIVATE_KEY_* del .env corresponde a la cuenta activa ` +
      `(${esperada}). Revisa que la clave de la red en uso este cargada.`
  );
}

/**
 * Ejecuta un envio que se ESPERA que falle y responde si efectivamente fallo.
 *
 * A diferencia de web3/ethers, `.send()` de TronWeb no lanza cuando la
 * transaccion revierte en cadena: la difunde y devuelve el txid. El resultado
 * real aparece en el receipt (`REVERT`, `OUT_OF_ENERGY`, ...). Un simple
 * try/catch daria el test por bueno sin haber comprobado nada.
 *
 * Cubre los dos caminos posibles:
 *   - rechazo local, antes de difundir (estimacion de energia) -> throw
 *   - revert en cadena -> receipt.result != 'SUCCESS'
 *
 * @returns {Promise<boolean>} true si la operacion fallo, como se esperaba
 */
async function fallo(tw, enviar) {
  let txid;
  try {
    txid = await enviar();
  } catch (err) {
    return true; // rechazada antes de llegar a la red
  }
  const info = await confirmar(tw, txid);
  return !info.receipt || info.receipt.result !== 'SUCCESS';
}

/**
 * Prepara el entorno de pruebas.
 *
 * @param {object} tronWebGlobal  el `tronWeb` que TronBox inyecta en los tests
 * @param {Array}  abi            ABI del contrato ya compilado
 * @param {string} address        direccion del contrato desplegado
 * @returns {{owner, userA, userB, comoOwner, comoA, comoB, confirmar, hex}}
 */
async function prepararEntorno(tronWebGlobal, abi, address) {
  const host = tronWebGlobal.fullNode.host;
  const claveOwner = localizarClaveDeployer(tronWebGlobal);

  const claves = {
    userA: derivarClave(claveOwner, 'userA'),
    userB: derivarClave(claveOwner, 'userB'),
  };

  const owner = TronWeb.address.fromPrivateKey(claveOwner);
  const direcciones = {
    userA: TronWeb.address.fromPrivateKey(claves.userA),
    userB: TronWeb.address.fromPrivateKey(claves.userB),
  };

  // --- Fondeo perezoso: solo si la wallet esta por debajo del minimo -------
  for (const etiqueta of ['userA', 'userB']) {
    const destino = direcciones[etiqueta];
    const saldo = (await tronWebGlobal.trx.getBalance(destino)) / 1e6;

    if (saldo < MINIMO_TRX) {
      const monto = FONDEO_TRX[etiqueta];
      console.log(
        `      [entorno] fondeando ${etiqueta} (${destino}) con ${monto} TRX ` +
          `(saldo actual: ${saldo})`
      );
      const tx = await tronWebGlobal.trx.sendTransaction(destino, monto * 1e6);
      await confirmar(tronWebGlobal, tx.txid || tx.transaction.txID);
    }
  }

  // --- Clientes firmando con cada wallet ----------------------------------
  const clientes = {
    owner: tronWebGlobal,
    userA: new TronWeb({ fullHost: host, privateKey: claves.userA }),
    userB: new TronWeb({ fullHost: host, privateKey: claves.userB }),
  };

  // Instancias del contrato ligadas a cada firmante. Se usa la API de TronWeb
  // en vez de la abstraccion de TronBox porque esta ultima expone `.name`
  // como el NOMBRE DEL ARTEFACTO (string), tapando el metodo name() del ABI.
  const comoOwner = await clientes.owner.contract(abi, address);
  const comoA = await clientes.userA.contract(abi, address);
  const comoB = await clientes.userB.contract(abi, address);

  return {
    owner,
    userA: direcciones.userA,
    userB: direcciones.userB,
    comoOwner,
    comoA,
    comoB,
    clientes,
    confirmar: (txid) => confirmar(tronWebGlobal, txid),
    fallo: (enviar) => fallo(tronWebGlobal, enviar),
    hex,
  };
}

module.exports = {
  prepararEntorno,
  derivarClave,
  confirmar,
  fallo,
  hex,
  redDe,
  direccionReutilizable,
  TronWeb,
};
