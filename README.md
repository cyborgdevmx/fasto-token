# Token FASTO

Smart contract TRC-20 sobre la red TRON. Desarrollado, auditado internamente y desplegado por
**[Cyborg Development](https://cyborgdev.io)**.

Este repositorio contiene el código fuente exacto del contrato que corre en mainnet, la suite de
pruebas, el runbook de despliegue, la auditoría interna y un script para que cualquiera verifique en
cadena lo que el proyecto publica.

> ## ✅ Desplegado y verificado en mainnet
>
> **Contrato:** [`TTV1d8yqbu4yRgd4mrc7oZvAG8NiEpSkkg`](https://tronscan.org/#/contract/TTV1d8yqbu4yRgd4mrc7oZvAG8NiEpSkkg)
> · Código fuente verificado en Tronscan (*perfect match*)
> · Supply fijo de 100,000,000 FASTO, sin función de mint
> · Contrato inmutable: sin proxy ni ruta de actualización

| Parámetro | Valor |
|---|---|
| Nombre | Fasto |
| Símbolo | FASTO |
| Decimales | 18 |
| Supply total | 100,000,000 FASTO (fijo) |
| Mint | Deshabilitado — la función no existe en el contrato |
| Burn | Habilitado para cualquier holder (`burn`, y `burnFrom` con allowance) |
| Pausable | Sí, solo el owner. Estando pausado tampoco se puede quemar |
| Owner (solo administración) | `TQ74nAWEpzsBUcN7JsS15nsHdFro9xESAD` — **con 0 FASTO** |
| Ownership | Transferible, **no renunciable** (`renounceOwnership` revierte) |
| Acuñación | 4 de agosto de 2026, tx `ba4e6e769e4e85d737c2a2a1cda0e154979e10f064d5847a7a18536bedf827ae` |

## Distribución del supply

El 30 de agosto de 2026 la totalidad del supply salió de la wallet del owner hacia cuatro billeteras,
una por propósito. La wallet del owner quedó con cero tokens y conserva solo los derechos de
administración (pausa y ownership).

| Canasta | Tokens | % | Dirección |
|---|---|---|---|
| Fundador | 20,000,000 | 20% | `TMjcetddsSofvfDyuQ6Ys2er2GXvXCmEtR` |
| Reserva | 30,000,000 | 30% | `TJ9cPFpV1Vz9m61Cie6bMC9DGHM8FqWygL` |
| Comunidad | 40,000,000 | 40% | `TCQhKL1MxtHQxxAEeXC2qEq8DyrJ2ub3kw` |
| Liquidez | 10,000,000 | 10% | `THPHJo9PShhNGL1Za5u7KtZBGprA58ZYpM` |

Las reglas completas —calendario de liberación del fundador, compromiso sobre la reserva, política
de emisión y quema, y la divulgación del poder de pausa— están en el **documento de reglas del
token (lite paper)** que publica el proyecto.

### Verificar en cadena

Sin instalar nada más que Node.js 18+ (usa el endpoint público de TronGrid, solo lectura):

```bash
node scripts/verificar-saldos.js
```

Comprueba `totalSupply`, el saldo de cada canasta y de la owner, que la suma sea exactamente
100,000,000, que `owner()` sea la dirección publicada y que el contrato no esté pausado. Termina con
código de salida distinto de cero si algo no coincide.

---

## El contrato

[`contracts/Fasto.sol`](contracts/Fasto.sol) hereda de `ERC20`, `ERC20Burnable`, `ERC20Pausable` y
`Ownable` de OpenZeppelin **5.6.1** (fijado en `package-lock.json`). El código propio se reduce a:

1. `INITIAL_SUPPLY` acuñado una única vez en el constructor hacia `initialOwner`. No existe otra
   ruta de emisión.
2. `pause()` / `unpause()` con `onlyOwner`.
3. `renounceOwnership()` sobrescrito para revertir siempre, de modo que el token nunca pueda quedar
   sin capacidad de pausa. `transferOwnership()` sigue disponible para migrar a multisig.
4. `_update` override sobre `(ERC20, ERC20Pausable)`.

## Verificación en Tronscan

Parámetros exactos con los que el bytecode en mainnet coincide (*perfect match*):

| Campo | Valor |
|---|---|
| Compiler | `tron_v0.8.26+commit.733b4d28` (el fork de TRON, no el de Ethereum) |
| Optimization | Enabled, `200` runs |
| VM version | `istanbul` |
| License | MIT |
| Archivo | [`verification/tronscan/Fasto.sol`](verification/tronscan/Fasto.sol) (fuente aplanado) |

Por qué existe un fuente aplanado con ese nombre exacto, y otras trampas que encontramos al
verificar, están documentadas en [`docs/DESPLIEGUE_MAINNET.md`](docs/DESPLIEGUE_MAINNET.md).

## Desarrollo

```bash
npm ci                     # NO `npm install`: el lock fija OpenZeppelin 5.6.1 y el bytecode depende de ello
cp .env.example .env       # claves de testnet; nunca se versionan

npm run compile
npm run migrate:nile       # o migrate:shasta
npm run test               # suite de 17 casos contra Nile (test:shasta para Shasta)
```

La suite corre contra una testnet real, no contra una cadena local; deriva y fondea sus propias
wallets de prueba desde la clave del `.env`. Tres de sus casos codifican invariantes del producto:
ausencia total de `mint` en el ABI, control de acceso de la pausa y el ownership, y que
`renounceOwnership()` reviente.

## Documentación

- [`docs/AUDITORIA_INTERNA.md`](docs/AUDITORIA_INTERNA.md) — hallazgos de la auditoría interna
  previa al despliegue, cómo se corrigieron, y los riesgos abiertos posteriores.
- [`docs/DESPLIEGUE_MAINNET.md`](docs/DESPLIEGUE_MAINNET.md) — runbook del despliegue y de la
  verificación, paso a paso.
- [`docs/evidencia/`](docs/evidencia/) — salidas de consola de las corridas en Nile, Shasta y mainnet.

## Estructura

```
fasto-token/
├── contracts/
│   ├── Fasto.sol               # el token
│   └── Migrations.sol          # auxiliar de TronBox
├── migrations/
│   └── 2_deploy_fasto.js       # despliegue; owner de mainnet hardcodeado a propósito
├── test/
│   ├── fasto.test.js           # suite de pruebas
│   └── helpers/entorno.js      # wallets derivadas, confirmación, formato de direcciones
├── verification/
│   ├── Fasto_flat.sol          # fuente aplanado
│   └── tronscan/Fasto.sol      # idéntico, con el nombre que exige la verificación
├── scripts/
│   └── verificar-saldos.js     # verificación en cadena, solo lectura
├── docs/
├── tronbox.js                  # redes y compilador (solc 0.8.26, optimizer 200, istanbul)
├── .env.example
└── package.json
```

## Seguridad

- Las claves privadas viven solo en `.env`, que está en `.gitignore` y nunca ha formado parte de
  este repositorio.
- El owner es una única wallet con poder de pausar el token. Está previsto migrar el ownership a un
  esquema multisig con `transferOwnership`, sin redesplegar.
- El contrato es inmutable. Cualquier cambio a este código sería un despliegue distinto y no afecta
  al token en producción.

## Licencia

MIT — ver [`LICENSE`](LICENSE).
