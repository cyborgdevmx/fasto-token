# Auditoría interna — Token FASTO (Fase 1)

**Fecha:** 2026-07-30
**Contrato:** `contracts/Fasto.sol` — TRC-20 sobre TRON
**Commit auditado:** `421e3bf`
**Auditor:** equipo técnico del proyecto (revisión interna, no sustituye auditoría externa)

## Alcance y método

Revisión estática del contrato y su cadena de compilación. Se verificó:

- Compilación con la configuración exacta de producción (solc 0.8.26, optimizer on, 200 runs, evmVersion `istanbul`).
- Introspección del ABI generado para confirmar la superficie pública real del contrato.
- Reproducibilidad del bytecode entre el código fuente modular y su versión aplanada.
- Composición del árbol de dependencias.

**No cubierto:** ejecución de la suite en testnet (bloqueada, ver *Pendiente*), análisis con herramientas de fuzzing/simbólico, revisión formal de OpenZeppelin v5 (se asume auditado upstream).

## Entorno verificado

| Elemento | Valor |
|---|---|
| solc | 0.8.26 (descargado por TronBox) |
| TronBox | 4.9.0 |
| OpenZeppelin Contracts | **5.6.1** (resuelto desde `^5.0.0`) |
| Node.js | v20.20.0 |
| Resultado de compilación | ✅ limpio, sin warnings |

## Superficie pública confirmada

18 funciones y 5 eventos. Extraídas del ABI compilado, no del código fuente:

```
allowance  approve  balanceOf  burn  burnFrom  decimals  INITIAL_SUPPLY
name  owner  pause  paused  renounceOwnership  symbol  totalSupply
transfer  transferFrom  transferOwnership  unpause

Eventos: Approval  OwnershipTransferred  Paused  Transfer  Unpaused
```

---

## Hallazgos

### H-1 · `renounceOwnership()` expuesto — **MEDIA** · ✅ **CORREGIDO**

> **Resolución (2026-07-30):** se optó por bloquearlo. Se añadió un override que revierte siempre, se cubrió con un caso de prueba y se regeneró el aplanado. En el ABI la función pasó de `nonpayable` a `pure`, confirmando el override. `transferOwnership()` sigue disponible para migrar a multisig. El análisis original se conserva abajo como registro.

Heredado de `Ownable` sin sobrescribir. Está en el ABI y es invocable por el owner.

**Impacto:** si se ejecuta —por error o por compromiso de la clave— el owner pasa a `address(0)` de forma **irreversible**. El token queda permanentemente sin capacidad de `pause()` / `unpause()`, eliminando la red de seguridad que justifica que el contrato sea pausable. No existe ruta de recuperación: requeriría redesplegar y migrar holders.

**Evidencia:** aparece en el ABI compilado; `grep -rn "renounce" contracts/` no arroja resultados → es heredado, no una decisión explícita del código propio.

**Recomendación:** decidir conscientemente entre las dos opciones y dejarlo asentado:

- *(a)* Bloquearlo, si nunca se pretende renunciar al ownership:
  ```solidity
  function renounceOwnership() public pure override {
      revert("FASTO: ownership no renunciable");
  }
  ```
- *(b)* Conservarlo y documentarlo como riesgo operativo aceptado, con la clave del owner en hardware wallet.

Cambiar esto **después** del despliegue en mainnet es imposible. Es la única decisión de este informe que debe tomarse antes del Entregable 2.

### H-8 · Los ajustes del compilador nunca se aplicaron — **CRÍTICA** · ✅ **CORREGIDO**

Descubierto al intentar verificar en Tronscan durante el ensayo de Shasta.

`tronbox.js` declaraba `optimizer` y `evmVersion` en `compilers.solc`, que es
donde los coloca Truffle. **TronBox los lee de `compilers.solc.settings`**, un
nivel más abajo. Al no encontrarlos usaba `{}` y compilaba sin optimizar y con
el `evmVersion` por defecto del compilador — sin emitir ninguna advertencia.

Estuvo así desde el primer commit. Se confirmó compilando el mismo fuente con
distintas combinaciones y comparándolo contra el bytecode desplegado: la única
que coincidía era *optimizer OFF, sin evmVersion*.

| | Bytecode runtime | Energía del deploy | Costo |
|---|---|---|---|
| Configuración rota | 10,566 hex | 1,164,069 | 126.10 TRX |
| Configuración corregida | **5,622 hex** | **668,087** | **72.66 TRX** |

**Impacto:**

- El contrato pesaba casi el doble y el despliegue en mainnet habría costado
  **~162 TRX en lugar de ~73**.
- El `evmVersion: istanbul`, documentado como requisito de compatibilidad con
  el TVM de TRON, **nunca se aplicó**.
- La verificación en Tronscan era **imposible** con los parámetros
  documentados, porque describían una compilación que jamás ocurrió. Se habría
  descubierto con el contrato ya inmutable en producción.

**Corrección:** los ajustes se movieron dentro de `settings`. El paso 2 del
runbook incluye ahora una comprobación del tamaño del bytecode que detecta la
regresión, ya que el fallo es silencioso.

### H-2 · El bytecode aplanado no coincide en metadata con el modular — **ALTA (bloquea Entregable 3)**

Se compiló `contracts/Fasto.sol` (modular, con imports de OZ) y `verification/Fasto_flat.sol` (aplanado) con configuración idéntica y se compararon los `deployedBytecode`:

| Métrica | Resultado |
|---|---|
| Longitud | idéntica (10,278 hex) |
| Prefijo común | 10,192 hex — **99.16% del runtime** |
| Bytes divergentes | 43, todos al final |
| Contenido divergente | hash IPFS del metadata CBOR |

Ambas colas terminan en `64736f6c634300081a0033` → mismo compilador, misma configuración. **La lógica ejecutable es idéntica**; solo difiere el hash del código fuente embebido en el metadata.

**Impacto:** Tronscan recompila el fuente que se le sube y compara el bytecode resultante contra el desplegado. Si se despliega desde el fuente modular pero se sube el aplanado, esos 43 bytes no coinciden → verificación fallida o, en el mejor caso, "partial match" sin candado verde.

**Recomendación:** desplegar en mainnet **desde el mismo fuente que se subirá a Tronscan**. Ver *Procedimiento sugerido* abajo.

### H-3 · `package-lock.json` no estaba versionado — **ALTA (resuelta parcialmente)**

El repositorio en `421e3bf` no incluía lock file. Con `@openzeppelin/contracts: "^5.0.0"`, un `npm install` en otra máquina o fecha puede resolver una versión distinta (aquí resolvió **5.6.1**), produciendo **bytecode diferente** y rompiendo tanto la reproducibilidad como la verificación en Tronscan.

**Estado:** el lock file ya se generó durante esta auditoría y fija OZ en 5.6.1. **Falta versionarlo** — sin ese commit el hallazgo sigue abierto.

**Recomendación:** commitear `package-lock.json` antes de cualquier despliegue, y usar `npm ci` (no `npm install`) en la máquina de deploy.

### H-4 · La pausa también bloquea `burn` — **INFORMATIVO**

El override de `_update` sobre `(ERC20, ERC20Pausable)` hace que `whenNotPaused` aplique a toda transferencia de saldo, incluida la quema (que internamente es `_update(from, address(0), value)`).

**Consecuencia:** con el token pausado, los holders **no pueden quemar** sus tokens. Es el comportamiento estándar de OpenZeppelin y probablemente el deseado, pero no está documentado en el README ni cubierto por la suite. Conviene que el cliente lo sepa explícitamente.

### H-5 · `burnFrom()` sin cobertura ni documentación — **BAJA**

Heredado de `ERC20Burnable`. Permite a un tercero quemar tokens de otra wallet consumiendo su `allowance`. Comportamiento estándar y seguro, pero:

- No aparece en la tabla de características del README (que solo menciona "Burn habilitado para cualquier holder").
- La suite no lo ejercita.

**Recomendación:** mencionarlo en el README y añadir un caso de prueba.

### H-6 · La suite de pruebas depende del orden — **BAJA (calidad)**

`test/fasto.test.js` usa `Fasto.deployed()` en el `before` y comparte una única instancia entre los 17 casos, mutando su estado (transferencia → quema sobre ese saldo → pausa → transferencia de ownership y retorno).

**Consecuencia:** los casos no son aislables (`--grep` sobre uno solo suele fallar por precondiciones ausentes) y re-ejecutar sin `migrate --reset` corre contra un contrato ya mutado. No es un defecto del contrato, sí una limitación a considerar al interpretar resultados.

**Recomendación:** ejecutar siempre `migrate --reset` inmediatamente antes de `test`, y capturar la salida completa de una corrida limpia como evidencia.

### H-7 · Cadena de suministro del tooling en la máquina de despliegue — **MEDIA (operacional)**

`npm audit` reporta 12 vulnerabilidades (10 altas, 1 moderada, 1 baja). **Ninguna afecta el bytecode desplegado**: todas entran por `tronbox` (devDependency) y sus transitivas (`axios`, `ws`, `tronweb`, `mocha`, `minimatch`, `glob`, `serialize-javascript`, …). Las dependencias de runtime del contrato son solo `@openzeppelin/contracts` y `dotenv`.

**Impacto real:** el riesgo no es sobre el token, sino sobre **la máquina que tendrá la clave privada de mainnet en `.env` durante el deploy**. Ese equipo ejecutará código de terceros con acceso al sistema de archivos.

**Recomendación:** firmar el despliegue desde hardware wallet, o hacerlo en un equipo limpio y vaciar `PRIVATE_KEY_MAINNET` inmediatamente después.

---

## Verificaciones superadas

| # | Verificación | Resultado |
|---|---|---|
| 1 | Compila sin errores ni warnings con la config de producción | ✅ |
| 2 | **Ausencia total de `mint`** — ninguna función del ABI contiene la subcadena | ✅ |
| 3 | `INITIAL_SUPPLY` = 100,000,000 × 10¹⁸, `constant` (inmutable, sin storage) | ✅ |
| 4 | Única acuñación posible: el `_mint` del constructor. Sin otra ruta de emisión | ✅ |
| 5 | `pause()` / `unpause()` protegidas con `onlyOwner` | ✅ |
| 6 | Herencia múltiple resuelta correctamente (`_update` sobre ERC20 + ERC20Pausable) | ✅ |
| 7 | Metadata: nombre `Fasto`, símbolo `FASTO`, 18 decimales | ✅ |
| 8 | Claves privadas fuera del control de versiones (`.gitignore` cubre `.env`, `*.key`, `*.pem`) | ✅ |
| 9 | Owner de mainnet correcto en la migración (`TQ74n…SAD`), sin depender del `.env` | ✅ |
| 10 | Lógica ejecutable idéntica entre fuente modular y aplanado (99.16% prefijo, difiere solo metadata) | ✅ |

## Entregables 2 y 3 — completados ✅

**Contrato en mainnet:** `TTV1d8yqbu4yRgd4mrc7oZvAG8NiEpSkkg`
**Owner:** `TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD`
**Código fuente verificado en Tronscan.**

Estado leído de la cadena tras el despliegue, de forma independiente al script:

| Lectura | Valor |
|---|---|
| `name` / `symbol` / `decimals` | Fasto / FASTO / 18 |
| `owner()` | `TQ74nAWE…` |
| `paused()` | `false` |
| `totalSupply()` | 100,000,000 FASTO |
| Saldo del owner | 100,000,000 FASTO |
| `renounceOwnership()` | revierte con `"FASTO: ownership no renunciable"` |

### Costo real

| Contrato | Energía | Costo |
|---|---|---|
| `Migrations` | 93,451 | 10.20 TRX |
| `Fasto` | 668,087 | 72.66 TRX |
| **Total** | | **82.86 TRX** |

Coincidió exactamente con lo medido en Shasta. Sin la corrección del hallazgo
H-8 habría costado ~145 TRX.

### Incidencia durante el despliegue

Las dos ejecuciones de `migrate` terminaron con `ERROR: Request failed with
status code 429` — límite de peticiones de la API pública de TronGrid, por el
volumen de consultas acumulado en la sesión. **En ambos casos el error ocurrió
después de que la transacción se confirmara en cadena**, al guardar el registro
local de la migración.

La primera cortó tras desplegar `Migrations` sin registrar su dirección en el
artefacto, lo que habría provocado un redespliegue innecesario de ~10 TRX al
reintentar. Se registró la dirección a mano en `build/contracts/Migrations.json`
y se relanzó con `--from 2` para desplegar únicamente el token.

**Recomendación para futuros despliegues:** usar una API key de TronGrid, o
espaciar las consultas de diagnóstico previas al despliegue.

## Riesgos abiertos tras el despliegue

Ninguno es un defecto del contrato; son decisiones de producto y operación que
quedan fuera del alcance de la Fase 1 pero que conviene atender:

1. ~~**Custodia de la clave del owner — CRÍTICO.**~~ ✅ **RESUELTO
   (2026-08-07).** El emisor confirmó que la frase semilla de `TQ74nAWE…`
   está respaldada.

   > El riesgo era el mayor del proyecto: `renounceOwnership()` está
   > bloqueado, pero perder esa clave produce el mismo efecto y peor — el
   > token no podría pausarse nunca más, el ownership no podría transferirse,
   > y los 100,000,000 FASTO quedarían inaccesibles de forma permanente.
   >
   > Con el respaldo confirmado, el escenario catastrófico queda cubierto. La
   > recomendación operativa que subsiste es la habitual: mantener la frase en
   > soporte físico, fuera de cualquier computadora y en más de una ubicación,
   > y que alguien de confianza sepa que ese respaldo existe.
2. **Concentración del 100% del supply en una sola wallet.** Correcto
   técnicamente, pero es la señal que todo detector de rug pull marca como
   riesgo máximo. Requiere un plan de distribución público antes de abrir
   mercado.
3. **Registro del token en Tronscan** (logo, sitio, redes). Es un trámite
   distinto de la verificación del código; sin él el token aparece sin
   identidad en las wallets.
4. **Liquidez.** Sin un pool en SunSwap el token no se puede comprar ni vender.
5. **Divulgación del poder de pausa** a los holders antes de que compren.
6. **Migración a multisig** con `transferOwnership`, sin redesplegar.

## Procedimiento seguido para Entregables 2 y 3

Derivado de H-2 y H-3, para maximizar la probabilidad de candado verde al primer intento:

1. ~~Resolver **H-1**~~ ✅ hecho: `renounceOwnership()` bloqueado, recompilado y aplanado regenerado.
2. Commitear `package-lock.json` (**H-3**) y usar `npm ci` en el equipo de deploy.
3. Sustituir el contenido de `contracts/Fasto.sol` por `verification/Fasto_flat.sol` (o desplegar desde un proyecto que use el aplanado), de modo que el bytecode en cadena lleve el metadata del **mismo** archivo que se subirá a Tronscan.
4. Ejecutar `migrate:nile --reset` + suite completa y **capturar la salida** (Entregable 1).
5. Desplegar en mainnet y guardar **dirección del contrato y TxID**.
6. Verificar en Tronscan con: solc `0.8.26`, optimizer **enabled**, runs `200`, EVM version `istanbul`, licencia MIT, subiendo `verification/Fasto_flat.sol`.

## Ejecución en testnet — Entregable 1 ✅

**Red:** Shasta · **Contrato:** `TCLVxQ6oUyyEaqKBuNC8TL5tPv8pTFVNr9` · **Owner:** `TPNHPiBTSuy1ZHJJJmHExd4BcfYcxhwH3m`

**Resultado: 17 de 17 casos superados** (12 min). Evidencia en `docs/evidencia/`.

Estado on-chain al terminar, consultado de forma independiente a la suite:

| Lectura | Valor |
|---|---|
| `name` / `symbol` / `decimals` | Fasto / FASTO / 18 |
| `owner()` | `TPNHPiBT…` — devuelto intacto tras la prueba de transferencia |
| `paused()` | `false` — reanudado correctamente |
| `totalSupply()` | 99,999,900 FASTO (exactamente 100 quemados por la prueba de burn) |

Se verificó aparte, con una llamada en seco al nodo, que `renounceOwnership()` revierte con el mensaje `"FASTO: ownership no renunciable"` — el caso de prueba pasa por el motivo correcto y no por un fallo genérico.

### Defectos encontrados al ejecutar (no detectables por lectura estática)

Los tres impedían completar el Entregable 1 y ninguno era visible sin correr contra una red real:

- **`accounts[0]` en la migración** — TronBox entrega `accounts` como *string* en migraciones, no como array. El owner se resolvía a `"T"` y el despliegue abortaba con `invalid address`. Solo afectaba testnet: en mainnet la dirección va hardcodeada, por eso nunca se manifestó.
- **`feeLimit` ignorado en `tronbox test`** — la configuración de `tronbox.js` se aplica en `migrate` pero no en `test`, que usa un default de ~100 TRX. El contrato requiere ~162 TRX de energía, así que las pruebas morían con `OUT_OF_ENERGY`. Ahora va explícito en el `deployer.deploy`.
- **Reverts que no se comprobaban** — `.send()` de TronWeb **no lanza** cuando una transacción revierte en cadena: la difunde y devuelve el txid. Los cuatro casos de control de acceso usaban `try/catch` y por tanto pasaban sin verificar nada. Se sustituyó por lectura de `receipt.result`.

Ese último punto es el más relevante en términos de seguridad: **la suite original daba por validado el control de acceso sin haberlo comprobado**.

### Adaptaciones para correr en testnet pública

`test/helpers/entorno.js` resuelve tres diferencias frente a un chain local:

- **Wallets**: una testnet pública solo expone la wallet del `.env` (`accounts.length === 1`). Se derivan `userA` y `userB` de forma determinista desde la clave del deployer y se fondean solas la primera vez, reutilizándose entre corridas.
- **Confirmación**: TRON cierra bloque cada ~3 s y Shasta llegó a tardar ~120 s en dar receipt. Toda transacción de estado se confirma explícitamente antes de leer.
- **Formato de direcciones**: las llamadas devuelven hex (`41…`) y TronBox entrega base58 (`T…`); se normaliza antes de comparar.

### Costo operativo

Desplegar el token cuesta **~126 TRX** de energía y `tronbox test` redespliega en cada corrida. Con `FASTO_ADDRESS_<RED>` en el `.env` se reutiliza el contrato existente y una corrida baja de ~180 TRX a ~30. Los faucets limitan por IP y por día, así que conviene tenerlo en cuenta al planificar iteraciones.
