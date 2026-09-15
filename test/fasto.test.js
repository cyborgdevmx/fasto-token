const Fasto = artifacts.require('Fasto');
const { prepararEntorno, direccionReutilizable } = require('./helpers/entorno');

/**
 * Suite de pruebas del token FASTO.
 *
 * Cubre punto por punto el bloque "1. Pruebas en testnet" del
 * Checklist_Despliegue_FASTO_Fase1.docx. Ejecutar antes de mainnet:
 *
 *   npm run migrate:nile && npm run test
 *
 * Corre contra una testnet real (Nile por defecto). Las wallets userA y userB
 * se derivan de la clave del deployer y se fondean solas la primera vez;
 * ver test/helpers/entorno.js.
 *
 * Las llamadas de solo lectura usan .call() y las que cambian estado .send(),
 * seguidas de confirmacion explicita: TRON cierra bloque cada ~3 s y leer
 * antes de eso devuelve el valor anterior.
 */

const DECIMALS = 18;
const UNIDAD = BigInt(10) ** BigInt(DECIMALS);
const EXPECTED_SUPPLY = BigInt('100000000') * UNIDAD;

// Las llamadas a contrato queman energia; margen holgado para no fallar por
// limite en vez de por la logica que se esta probando.
const OPCIONES = { feeLimit: 1_000_000_000 };

const aBigInt = (v) => BigInt(v.toString());

contract('Fasto — Token TRC-20', () => {
  let e; // entorno: wallets, instancias por firmante y utilidades
  let token; // instancia firmando como owner

  before(async function () {
    this.timeout(300000); // el fondeo inicial de wallets puede tardar

    // Si hay FASTO_ADDRESS_<RED> definida se reutiliza ese contrato (ver .env
    // y migrations/2_deploy_fasto.js). Evita redesplegar en cada corrida, que
    // en testnet cuesta ~126 TRX de energia. La variable es por red: una
    // direccion de Nile no existe en Shasta.
    const reutilizar = direccionReutilizable(tronWeb);
    const direccion = reutilizar || (await Fasto.deployed()).address;
    if (reutilizar) console.log(`      [entorno] reutilizando ${reutilizar}`);

    e = await prepararEntorno(tronWeb, Fasto.abi, direccion);
    token = e.comoOwner;
  });

  // ---------------------------------------------------------------
  //  Parametros base
  // ---------------------------------------------------------------
  describe('Parametros del token', () => {
    it('el nombre es "Fasto"', async () => {
      assert.equal(await token.name().call(), 'Fasto');
    });

    it('el simbolo es "FASTO"', async () => {
      assert.equal(await token.symbol().call(), 'FASTO');
    });

    it('tiene 18 decimales', async () => {
      assert.equal((await token.decimals().call()).toString(), String(DECIMALS));
    });

    it('el supply total es 100,000,000 FASTO', async () => {
      const total = aBigInt(await token.totalSupply().call());
      assert.equal(total.toString(), EXPECTED_SUPPLY.toString());
    });

    it('el owner recibio el supply completo al desplegar', async () => {
      const bal = aBigInt(await token.balanceOf(e.owner).call());
      assert.equal(bal.toString(), EXPECTED_SUPPLY.toString());
    });
  });

  // ---------------------------------------------------------------
  //  Supply fijo: no debe existir forma de acuñar mas tokens
  // ---------------------------------------------------------------
  describe('Supply fijo (mint deshabilitado)', () => {
    it('el contrato NO expone ninguna funcion mint', () => {
      const nombres = Fasto.abi
        .filter((x) => x.type === 'function')
        .map((x) => x.name.toLowerCase());
      const conMint = nombres.filter((n) => n.includes('mint'));
      assert.deepEqual(
        conMint,
        [],
        `Se encontraron funciones de mint: ${conMint.join(', ')}`
      );
    });
  });

  // ---------------------------------------------------------------
  //  Transferencias
  // ---------------------------------------------------------------
  describe('Transferencias', () => {
    const MONTO = BigInt(1000) * UNIDAD;

    it('permite transferir entre wallets', async () => {
      const antes = aBigInt(await token.balanceOf(e.userA).call());

      const txid = await token
        .transfer(e.userA, MONTO.toString())
        .send(OPCIONES);
      await e.confirmar(txid);

      const despues = aBigInt(await token.balanceOf(e.userA).call());
      assert.equal(
        (despues - antes).toString(),
        MONTO.toString(),
        'userA debe recibir exactamente el monto transferido'
      );
    });

    it('revierte si se transfiere mas del balance disponible', async () => {
      const exceso = (EXPECTED_SUPPLY * BigInt(2)).toString();
      const fallo = await e.fallo(() =>
        e.comoA.transfer(e.userB, exceso).send(OPCIONES)
      );
      assert.ok(fallo, 'Deberia haber revertido por saldo insuficiente');
    });
  });

  // ---------------------------------------------------------------
  //  Burn
  // ---------------------------------------------------------------
  describe('Burn', () => {
    it('un holder puede quemar sus tokens y el supply baja', async () => {
      const antes = aBigInt(await token.totalSupply().call());
      const quemar = BigInt(100) * UNIDAD;

      const txid = await e.comoA.burn(quemar.toString()).send(OPCIONES);
      await e.confirmar(txid);

      const despues = aBigInt(await token.totalSupply().call());
      assert.equal(
        despues.toString(),
        (antes - quemar).toString(),
        'el totalSupply debe disminuir exactamente lo quemado'
      );
    });
  });

  // ---------------------------------------------------------------
  //  Pausable
  // ---------------------------------------------------------------
  describe('Pausable', () => {
    it('arranca sin pausa', async () => {
      assert.equal(await token.paused().call(), false);
    });

    it('el owner puede pausar y las transferencias revierten', async () => {
      const txid = await token.pause().send(OPCIONES);
      await e.confirmar(txid);
      assert.equal(await token.paused().call(), true);

      const fallo = await e.fallo(() =>
        token.transfer(e.userB, '1000').send(OPCIONES)
      );
      assert.ok(fallo, 'La transferencia deberia revertir estando pausado');
    });

    it('el owner puede reanudar y las transferencias vuelven a funcionar', async () => {
      const txid = await token.unpause().send(OPCIONES);
      await e.confirmar(txid);
      assert.equal(await token.paused().call(), false);

      const antes = aBigInt(await token.balanceOf(e.userB).call());
      const tx2 = await token.transfer(e.userB, '1000').send(OPCIONES);
      await e.confirmar(tx2);

      const despues = aBigInt(await token.balanceOf(e.userB).call());
      assert.equal((despues - antes).toString(), '1000');
    });

    it('una wallet que no es owner NO puede pausar', async () => {
      const fallo = await e.fallo(() => e.comoA.pause().send(OPCIONES));
      assert.ok(fallo, 'Solo el owner deberia poder pausar');
      assert.equal(
        await token.paused().call(),
        false,
        'el token debe seguir sin pausa tras el intento'
      );
    });
  });

  // ---------------------------------------------------------------
  //  Ownership (ruta de migracion futura a multisig)
  // ---------------------------------------------------------------
  describe('Ownership', () => {
    it('el owner inicial es la cuenta de despliegue', async () => {
      // owner() devuelve hex (41...) y las wallets vienen en base58 (T...):
      // hay que normalizar antes de comparar.
      assert.equal(e.hex(await token.owner().call()), e.hex(e.owner));
    });

    it('el ownership se puede transferir y luego devolver', async () => {
      const ida = await token.transferOwnership(e.userA).send(OPCIONES);
      await e.confirmar(ida);
      assert.equal(e.hex(await token.owner().call()), e.hex(e.userA));

      // Devolver para no afectar pruebas posteriores.
      const vuelta = await e.comoA.transferOwnership(e.owner).send(OPCIONES);
      await e.confirmar(vuelta);
      assert.equal(e.hex(await token.owner().call()), e.hex(e.owner));
    });

    it('una wallet ajena NO puede transferir el ownership', async () => {
      const fallo = await e.fallo(() =>
        e.comoB.transferOwnership(e.userB).send(OPCIONES)
      );
      assert.ok(fallo, 'Solo el owner deberia poder transferir ownership');
      assert.equal(e.hex(await token.owner().call()), e.hex(e.owner));
    });

    // Hallazgo H-1 de la auditoria interna: renounceOwnership dejaria el
    // contrato sin owner de forma irreversible, inutilizando pause/unpause.
    // Se bloqueo con un override que revierte siempre.
    it('el ownership NO se puede renunciar, ni siquiera por el owner', async () => {
      const fallo = await e.fallo(() =>
        token.renounceOwnership().send(OPCIONES)
      );
      assert.ok(fallo, 'renounceOwnership deberia revertir siempre');
      assert.equal(
        e.hex(await token.owner().call()),
        e.hex(e.owner),
        'el owner debe seguir intacto tras el intento'
      );
    });
  });
});
