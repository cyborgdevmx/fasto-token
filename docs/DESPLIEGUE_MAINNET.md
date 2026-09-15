# Runbook — Despliegue en mainnet y verificación en Tronscan

Entregables 2 y 3 de la Fase 1. Operación **irreversible**: el contrato no se
puede modificar ni borrar una vez desplegado.

Datos medidos en la corrida real de testnet y consultados en mainnet el
2026-07-30. Los valores de energía pueden variar; el paso 0 los revalida.

---

## Antes de empezar

| Dato | Valor |
|---|---|
| Owner inicial (hardcodeado en la migración) | `TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD` |
| Compilador | **`tron_v0.8.26+commit.733b4d28`** — el de TRON, no el estándar |
| Optimizer | enabled, `200` runs |
| EVM version | `istanbul` |
| Licencia | MIT |
| Energía que consume el deploy | ~668,087 (medido, optimizado) |
| Costo estimado | **~73 TRX** de energía + bandwidth |
| `feeLimit` configurado | 1,500 TRX (tope, no cargo) |

> **Procedimiento validado end-to-end en Shasta.** El contrato
> `TDSqeSTfsaQ8mMEZFY9XuxqV7oCNVqHzEe` se desplegó y verificó con éxito
> siguiendo estos pasos. Los cinco detalles que hicieron fallar los intentos
> previos están señalados abajo con ⚠.

**Argumento del constructor, ABI-encoded** (se necesita en el paso 8):

```
0000000000000000000000009b0e399b255597b643ca2d603cfdd18c38e64698
```

---

## Paso 0 — Fondear la wallet · BLOQUEANTE

La wallet `TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD` tenía **176.47 TRX** al escribir
esto. El deploy cuesta ~172 TRX: el margen es de ~4 TRX.

**Un deploy que se queda sin energía falla Y quema el TRX consumido.** En la
prueba de Nile un `OUT_OF_ENERGY` se llevó 65.74 TRX sin desplegar nada.

**Fondea la wallet hasta al menos 350 TRX** antes de continuar. El sobrante no
se pierde: queda en la wallet del cliente.

Revalida el costo y el saldo justo antes de desplegar:

```bash
node -e "
const OWNER='TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD', ENERGIA=1616938;
Promise.all([
  fetch('https://api.trongrid.io/wallet/getchainparameters').then(r=>r.json()),
  fetch('https://api.trongrid.io/wallet/getaccount',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({address:OWNER,visible:true})}).then(r=>r.json()),
]).then(([p,cuenta])=>{
  const precio=p.chainParameter.find(x=>x.key==='getEnergyFee').value;
  const costo=ENERGIA*precio/1e6, saldo=(cuenta.balance||0)/1e6;
  console.log('precio energia :', precio, 'sun');
  console.log('costo estimado : ~'+costo.toFixed(0), 'TRX (+ ~10 de bandwidth)');
  console.log('saldo wallet   :', saldo, 'TRX');
  console.log('margen         :', (saldo-costo-10).toFixed(0), 'TRX');
  console.log(saldo > costo+150 ? '=> LISTO PARA DESPLEGAR' : '=> FONDEA MAS TRX ANTES DE CONTINUAR');
});
"
```

Si `getEnergyFee` subiera a 210, el deploy costaría ~340 TRX y harían falta
~500 en la wallet. Por eso el chequeo se hace justo antes, no de memoria.

---

## Paso 1 — Dependencias exactas

```bash
cd fasto-token
git pull
npm ci        # NO uses `npm install`
```

`npm ci` respeta `package-lock.json` y fija OpenZeppelin en **5.6.1**. Con
`npm install`, el rango `^5.0.0` puede resolver otra versión, cambiar el
bytecode y romper la verificación en Tronscan (hallazgo H-3 de la auditoría).

Comprueba:

```bash
node -p "require('@openzeppelin/contracts/package.json').version"   # 5.6.1
```

---

## Paso 2 — Desplegar desde el fuente aplanado

Tronscan recompila el archivo que se le sube y lo compara contra el bytecode en
cadena. El fuente modular y el aplanado generan **el mismo código ejecutable**,
pero distinto hash de metadata (43 bytes al final). Desplegando desde el mismo
archivo que se subirá se maximiza la probabilidad de coincidencia exacta y
candado verde (hallazgo H-2).

```bash
cp contracts/Fasto.sol /tmp/Fasto_modular.sol.bak   # respaldo
cp verification/Fasto_flat.sol contracts/Fasto.sol
npm run compile:clean
```

Verifica que el contrato compilado sea el esperado:

```bash
node -e "
const a=require('./build/contracts/Fasto.json').abi;
const f=a.filter(x=>x.type==='function').map(x=>x.name);
console.log('funciones:', f.sort().join(' '));
console.log('sin mint :', !f.some(n=>n.toLowerCase().includes('mint')));
console.log('renounce :', a.find(x=>x.name==='renounceOwnership').stateMutability);
"
```

Debe imprimir `sin mint : true` y `renounce : pure` (el override que revierte).

Y esta comprobación, que detecta si los ajustes del compilador se están
ignorando en silencio:

```bash
node -e "
const b=require('./build/contracts/Fasto.json').deployedBytecode.length;
console.log('bytecode:', b, 'hex');
console.log(b < 7000 ? 'OK: optimizado' : 'ALTO: NO esta optimizado, revisa compilers.solc.settings en tronbox.js');
"
```

Optimizado son ~5,622 hex; sin optimizar, ~10,566. Si sale el aviso, los
`optimizer` y `evmVersion` de `tronbox.js` están fuera de `settings` y TronBox
los está descartando sin avisar — desplegar así cuesta casi el doble y hace
imposible verificar en Tronscan con los parámetros del paso 8.

---

## Paso 3 — Cargar la clave privada

En `.env`:

```
PRIVATE_KEY_MAINNET=<clave de la wallet del cliente>
```

- Solo en el momento del despliegue. **Se vacía en el paso 6.**
- `.env` está en `.gitignore`; nunca lo subas ni lo mandes por chat o correo.
- Lo ideal es firmar desde hardware wallet. Si no es posible, hazlo en un
  equipo limpio: el `npm ci` instala dependencias de terceros que corren en
  la misma máquina donde estará la clave (hallazgo H-7).

Confirma que la clave corresponde a la wallet correcta **antes** de desplegar:

```bash
node -e "
require('dotenv').config();
const TW=(require('tronweb').TronWeb)||require('tronweb');
const d=TW.address.fromPrivateKey(process.env.PRIVATE_KEY_MAINNET);
console.log('desplegara desde:', d);
console.log('coincide con el owner:', d==='TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD');
"
```

---

## Paso 4 — Desplegar

```bash
npm run migrate:mainnet
```

El script imprime un banner de confirmación con el owner antes de desplegar.
**Léelo.** No lleva `--reset`, deliberadamente: evita redesplegar por accidente.

**Guarda de la salida:**

- Dirección del contrato (base58 `T…` y hex `41…`)
- TxID del despliegue

Si falla con `OUT_OF_ENERGY`: el TRX consumido se perdió. Vuelve al paso 0,
fondea más y reintenta. El contrato **no** quedó desplegado.

---

## Paso 5 — Comprobar el estado on-chain

Sustituye `<DIRECCION>` por la dirección obtenida:

```bash
node -e "
require('dotenv').config();
const TW=(require('tronweb').TronWeb)||require('tronweb');
const tw=new TW({fullHost:'https://api.trongrid.io',privateKey:process.env.PRIVATE_KEY_MAINNET});
(async()=>{
  const abi=require('./build/contracts/Fasto.json').abi;
  const c=await tw.contract(abi,'<DIRECCION>');
  const U=10n**18n;
  console.log('name       :', await c.name().call());
  console.log('symbol     :', await c.symbol().call());
  console.log('decimals   :', (await c.decimals().call()).toString());
  console.log('owner      :', TW.address.fromHex(await c.owner().call()));
  console.log('paused     :', await c.paused().call());
  const ts=BigInt((await c.totalSupply().call()).toString());
  console.log('totalSupply:', (ts/U).toString(), 'FASTO');
  const bal=BigInt((await c.balanceOf('TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD').call()).toString());
  console.log('saldo owner:', (bal/U).toString(), 'FASTO');
})();
"
```

Esperado: `Fasto` / `FASTO` / `18`, owner `TQ74nAWE…`, `paused false`,
`totalSupply` **100000000** y el owner con el supply completo.

Comprueba también que el ownership no sea renunciable (llamada en seco, no
gasta nada):

```bash
node -e "
fetch('https://api.trongrid.io/wallet/triggerconstantcontract',{
 method:'POST',headers:{'Content-Type':'application/json'},
 body:JSON.stringify({owner_address:'TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD',
 contract_address:'<DIRECCION>',function_selector:'renounceOwnership()',visible:true})
}).then(r=>r.json()).then(j=>{
 const cr=(j.constant_result||[])[0]||'';
 console.log('revert:', Buffer.from(cr.slice(136),'hex').toString('utf8').trim());
});
"
```

Debe devolver `FASTO: ownership no renunciable`.

---

## Paso 6 — Vaciar la clave privada · NO LO OMITAS

Deja `PRIVATE_KEY_MAINNET=` vacío en `.env` inmediatamente después del
despliegue. Quien tenga esa clave controla la pausa del token y el ownership.

---

## Paso 7 — Restaurar el fuente modular

```bash
cp /tmp/Fasto_modular.sol.bak contracts/Fasto.sol
```

`verification/Fasto_flat.sol` se conserva versionado: es el archivo que se
subió a Tronscan y debe quedar como registro de lo desplegado.

---

## Paso 8 — Verificar en Tronscan

Ve a `https://tronscan.org/#/contract/<DIRECCION>/code` y usa **exactamente**:

| Campo | Valor |
|---|---|
| Contract Address | la dirección obtenida en el paso 4 |
| Main Contract | `Fasto` |
| Solidity Compiler Version | ⚠ **`tron_v0.8.26+commit.733b4d28`** |
| Optimization | **Activated** |
| Runs | `200` |
| VM version | ⚠ **`istanbul`** |
| ViaIR | `No` |
| License | MIT License (MIT) |
| Contract File | ⚠ subir **`verification/tronscan/Fasto.sol`** |
| Constructor Arguments | `0000000000000000000000009b0e399b255597b643ca2d603cfdd18c38e64698` |

Al terminar debe aparecer *Contract Verified* con el candado.

### ⚠ Los cuatro detalles que hacen fallar la verificación

Cada uno se descubrió fallando en el ensayo de Shasta, y todos producen el
mismo mensaje inútil: *"verification failed. Please confirm the correct
parameters and try again"*.

1. **El compilador debe ser la variante `tron_`.** La lista ofrece
   `v0.8.26+commit.8a97fa7a` (solc estándar de Ethereum) y
   `tron_v0.8.26+commit.733b4d28` (el de TRON, release `tv_0.8.26`). TronBox
   usa el segundo. Mismo número de versión, binarios distintos, bytecode
   distinto.

2. **`VM version` se resetea a `default` cada vez que cambias el compilador.**
   Hay que volver a ponerlo en `istanbul` justo antes de enviar. Fue el último
   fallo del ensayo, con todo lo demás ya correcto.

3. **El archivo debe llamarse `Fasto.sol`, exactamente.** El nombre del fuente
   entra en el hash de metadata que el compilador incrusta al final del
   bytecode. Subir `Fasto_flat.sol` cambia esos 43 bytes finales y la
   comparación falla. Por eso existe `verification/tronscan/Fasto.sol`: mismo
   contenido, con el nombre que espera la verificación.

4. **`Runs` debe ser `200`, no `0`.** El formulario trae `0` por defecto, que
   no significa "sin optimizar" sino "optimizar para un despliegue único" —
   otro bytecode.

### Comprobarlo antes de subir nada

Esta simulación reproduce localmente lo que hará Tronscan. Si imprime `true`,
la verificación va a pasar:

```bash
npm install solc@0.8.26 --no-save   # solo para esta comprobación

node -e "
const wrapper=require('solc/wrapper'), fs=require('fs');
const solc=wrapper(require(process.env.HOME+'/.tronbox/solc/soljson_v0.8.26.js'));
const fuente=fs.readFileSync('verification/tronscan/Fasto.sol','utf8');
const enCadena=require('./build/contracts/Fasto.json').deployedBytecode.replace(/^0x/,'').toLowerCase();
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',
  sources:{'Fasto.sol':{content:fuente}},
  settings:{optimizer:{enabled:true,runs:200},evmVersion:'istanbul',
  outputSelection:{'*':{'*':['evm.deployedBytecode.object']}}}})));
console.log('coincide:', out.contracts['Fasto.sol'].Fasto.evm.deployedBytecode.object.toLowerCase()===enCadena);
"
```

---

## Después del despliegue

Actualiza en el repo, en el mismo commit:

- `README.md` — dirección del contrato en mainnet y TxID
- `docs/AUDITORIA_INTERNA.md` — cerrar Entregables 2 y 3 con la evidencia

Notas para el cliente:

- **Estando pausado tampoco se puede quemar.** La pausa aplica a toda
  transferencia de saldo, incluido `burn` (hallazgo H-4). Es el comportamiento
  estándar de OpenZeppelin.
- Para migrar a multisig más adelante: `transferOwnership(<dirección>)`. No
  requiere redesplegar. **`renounceOwnership()` está bloqueado a propósito**,
  para que el token no pueda quedar sin capacidad de pausa.
- El supply es fijo: no existe ninguna función de emisión.
