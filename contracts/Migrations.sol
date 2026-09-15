// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @dev Contrato auxiliar estandar de TronBox/Truffle para llevar registro
///      de las migraciones ejecutadas. No forma parte del token.
contract Migrations {
    address public owner;
    uint256 public last_completed_migration;

    constructor() {
        owner = msg.sender;
    }

    modifier restricted() {
        require(msg.sender == owner, "Migrations: solo el owner");
        _;
    }

    function setCompleted(uint256 completed) external restricted {
        last_completed_migration = completed;
    }
}
