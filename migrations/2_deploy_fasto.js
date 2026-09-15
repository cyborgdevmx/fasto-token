const Fasto = artifacts.require('Fasto');

/**
 * Despliegue del token FASTO.
 *
 * El constructor recibe `initialOwner`: la wallet que recibe los
 * 100,000,000 FASTO y queda como owner (pause/unpause/transferOwnership).
 *
 * En mainnet DEBE ser la wallet del cliente:
 *   TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD
 *
 * En testnet se usa OWNER_ADDRESS_TESTNET del .env, o por defecto la
 * propia cuenta que despliega.
 */

const MAINNET_OWNER = 'TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD';

module.exports = async function (deployer, network, accounts) {
  let initialOwner;

  // ---------------------------------------------------------------------
  //  Reutilizacion de un contrato ya desplegado en testnet
  //  `tronbox test` vuelve a desplegar en cada corrida, y en Nile eso cuesta
  //  ~126 TRX de energia. Definiendo FASTO_ADDRESS_<RED> en el .env se
  //  reutiliza el contrato existente y una corrida baja de ~180 TRX a ~30.
  //  La variable es por red (FASTO_ADDRESS_NILE, FASTO_ADDRESS_SHASTA):
  //  una direccion solo existe en la red donde se desplego.
  //  Nunca aplica en mainnet: alli el despliegue debe ser siempre explicito.
  // ---------------------------------------------------------------------
  const reutilizar = (
    process.env[`FASTO_ADDRESS_${String(network).toUpperCase()}`] || ''
  ).trim();
  if (reutilizar && network !== 'mainnet') {
    Fasto.address = reutilizar; // hace que Fasto.deployed() resuelva a esta
    console.log(`\n[${network}] Reutilizando contrato existente: ${reutilizar}`);
    console.log('  (vacia FASTO_ADDRESS en .env para desplegar uno nuevo)\n');
    return;
  }

  if (network === 'mainnet') {
    initialOwner = MAINNET_OWNER;
    console.log('\n=============================================');
    console.log('  DESPLIEGUE EN MAINNET — PRODUCCION');
    console.log('  Owner inicial:', initialOwner);
    console.log('  Verifica esta direccion antes de continuar.');
    console.log('=============================================\n');
  } else {
    // TronBox entrega `accounts` como string (una sola direccion) en las
    // migraciones, no como array. Usar accounts[0] devolveria la primera
    // LETRA de la direccion ("T") y el deploy falla con "invalid address".
    const cuentas = Array.isArray(accounts) ? accounts : [accounts];
    initialOwner = process.env.OWNER_ADDRESS_TESTNET || cuentas[0];
    console.log(`\n[${network}] Owner inicial: ${initialOwner}\n`);
  }

  if (!initialOwner) {
    throw new Error(
      'No se definio initialOwner. Revisa el .env o la red seleccionada.'
    );
  }

  // El feeLimit de tronbox.js se aplica en `tronbox migrate` pero NO en
  // `tronbox test`, que usa un default mas bajo (~100 TRX). Desplegar este
  // contrato consume ~1.62M de energia (~162 TRX), asi que sin este limite
  // explicito el deploy falla con OUT_OF_ENERGY solo al correr las pruebas.
  await deployer.deploy(Fasto, initialOwner, { feeLimit: 1_500_000_000 });
  const instance = await Fasto.deployed();

  console.log('-----------------------------------------------');
  console.log('  Token FASTO desplegado');
  console.log('  Direccion del contrato:', instance.address);
  console.log('  Red:', network);
  console.log('  Owner:', initialOwner);
  console.log('-----------------------------------------------');
  console.log('  Guarda esta direccion y el TxID: se necesitan');
  console.log('  para la verificacion en Tronscan.');
  console.log('-----------------------------------------------\n');
};
