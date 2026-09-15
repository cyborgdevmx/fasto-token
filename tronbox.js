require('dotenv').config();

/**
 * Configuracion TronBox — Token FASTO (CyborgDev, Fase 1)
 *
 * Las claves privadas NUNCA van en este archivo: se leen de .env,
 * que esta excluido del control de versiones via .gitignore.
 *
 * Redes:
 *   development -> TronBox Runtime Environment local (tests rapidos)
 *   nile        -> testnet Nile   (recomendada para pruebas)
 *   shasta      -> testnet Shasta (alternativa)
 *   mainnet     -> PRODUCCION. Usar solo tras aprobar todo el checklist.
 */

module.exports = {
  networks: {
    development: {
      privateKey: process.env.PRIVATE_KEY_DEV,
      userFeePercentage: 100,
      feeLimit: 1_000_000_000,
      fullHost: 'http://127.0.0.1:9090',
      network_id: '9',
    },

    nile: {
      privateKey: process.env.PRIVATE_KEY_NILE,
      userFeePercentage: 100,
      feeLimit: 1_000_000_000, // 1,000 TRX max por transaccion
      fullHost: 'https://nile.trongrid.io',
      network_id: '3',
    },

    shasta: {
      privateKey: process.env.PRIVATE_KEY_SHASTA,
      userFeePercentage: 100,
      feeLimit: 1_000_000_000,
      fullHost: 'https://api.shasta.trongrid.io',
      network_id: '2',
    },

    // ---------------------------------------------------------------
    //  MAINNET — PRODUCCION
    //  Owner inicial: TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD
    //  No desplegar aqui hasta completar el checklist de testnet.
    // ---------------------------------------------------------------
    mainnet: {
      privateKey: process.env.PRIVATE_KEY_MAINNET,
      userFeePercentage: 100,
      feeLimit: 1_500_000_000, // 1,500 TRX de margen para el deploy
      fullHost: 'https://api.trongrid.io',
      network_id: '1',
    },
  },

  // Las pruebas corren contra una testnet real: cada transaccion espera
  // confirmacion en bloque (~3 s) y el fondeo inicial de las wallets
  // auxiliares tarda mas. El timeout por defecto de Mocha (2 s) es
  // insuficiente y produce fallos que no tienen que ver con el contrato.
  mocha: {
    // Shasta llega a tardar ~40 s en dar el receipt de una transaccion, y
    // algunos casos encadenan dos. Con margen para no fallar por reloj.
    timeout: 300000,
  },

  compilers: {
    solc: {
      version: '0.8.26',
      // ATENCION: optimizer y evmVersion DEBEN ir dentro de `settings`.
      // TronBox los lee de `compilers.solc.settings`; puestos un nivel mas
      // arriba (como los acepta Truffle) se ignoran en silencio y el contrato
      // se compila sin optimizar y con el evmVersion por defecto del
      // compilador. Eso duplica el tamano del bytecode, encarece el
      // despliegue y hace imposible verificar en Tronscan con los valores
      // que documentamos.
      settings: {
        // IMPORTANTE: estos mismos valores deben usarse al verificar en
        // Tronscan, o la verificacion del codigo fuente fallara.
        optimizer: {
          enabled: true,
          runs: 200,
        },
        evmVersion: 'istanbul', // compatible con el TVM de TRON
      },
    },
  },
};
