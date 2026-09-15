// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ============================================================================
//  Fasto (FASTO) — Token TRC-20 sobre la red TRON
//  Desarrollado por CyborgDev — Fase 1
//
//  Configuracion confirmada por el cliente:
//    - Nombre .............. Fasto
//    - Simbolo ............. FASTO
//    - Decimales ........... 18
//    - Supply total ........ 100,000,000 FASTO (fijo, acuñado 1 sola vez)
//    - Mint ................ DESHABILITADO (no existe funcion mint)
//    - Burn ................ HABILITADO (cualquier holder quema sus tokens)
//    - Pausable ............ SI (solo el owner pausa/reanuda transferencias)
//    - Owner ............... wallet unica (transferible, NO renunciable)
//
//  NOTA: el TVM de TRON es compatible con el EVM. Este contrato se compila
//  con solc 0.8.x y OpenZeppelin Contracts v5.x, y se despliega en TRON con
//  TronBox / TronIDE. En TRON la unidad de gas se llama "energy/bandwidth".
// ============================================================================

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract Fasto is ERC20, ERC20Burnable, ERC20Pausable, Ownable {
    // Supply fijo: 100,000,000 tokens con 18 decimales.
    uint256 public constant INITIAL_SUPPLY = 100_000_000 * 10 ** 18;

    /// @param initialOwner Wallet que recibira el supply total y el control admin.
    constructor(address initialOwner)
        ERC20("Fasto", "FASTO")
        Ownable(initialOwner)
    {
        // Acuñacion unica del supply total hacia el owner inicial.
        // No hay ninguna otra ruta de emision en el contrato: el supply
        // queda fijo de forma permanente (sin dilucion futura posible).
        _mint(initialOwner, INITIAL_SUPPLY);
    }

    /// @notice Pausa todas las transferencias del token. Solo el owner.
    /// @dev Red de seguridad ante un exploit o bug detectado.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Reanuda las transferencias del token. Solo el owner.
    function unpause() external onlyOwner {
        _unpause();
    }

    // ------------------------------------------------------------------------
    //  Ownership no renunciable
    //  Ownable expone renounceOwnership(), que deja el owner en address(0) de
    //  forma irreversible. Eso inutilizaria pause()/unpause() para siempre y
    //  no habria ruta de recuperacion salvo redesplegar y migrar holders.
    //  Se bloquea de forma permanente. Para ceder el control (p. ej. a un
    //  multisig) usar transferOwnership(), que si permanece disponible.
    // ------------------------------------------------------------------------
    function renounceOwnership() public pure override {
        revert("FASTO: ownership no renunciable");
    }

    // ------------------------------------------------------------------------
    //  Resolucion de herencia multiple (OpenZeppelin v5)
    //  ERC20 y ERC20Pausable definen _update; se combina aqui para que el
    //  bloqueo por pausa aplique a mint, burn y transfer.
    // ------------------------------------------------------------------------
    function _update(address from, address to, uint256 value)
        internal
        override(ERC20, ERC20Pausable)
    {
        super._update(from, to, value);
    }
}
