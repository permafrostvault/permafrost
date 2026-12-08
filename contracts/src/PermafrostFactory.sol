// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PermafrostVault} from "./PermafrostVault.sol";
import {WotsVerifier} from "./WotsVerifier.sol";

/// @title PermafrostFactory
/// @notice Creates one PermafrostVault per first key: an EIP-1167 clone at a CREATE2 address with salt = pkHash of the
/// vault's first one-time key. The caller passes the full first public key, so pkHash (which commits to pubSeed) is
/// computed here; a front-runner can only create the exact same vault. The address is known before deployment, so a
/// user can receive funds first and create the vault later.
/// @dev Holds no funds. Deposit caps per asset are fixed in the constructor (unaudited code, limit the blast radius).
contract PermafrostFactory {
    address public immutable implementation;
    address public immutable reserve;

    mapping(address => uint256) public capOf; // asset (address(0) = ETH) => max balance per vault; 0 = not listed
    address[] public listedAssets;
    mapping(address => bool) public isVault;
    address[] public vaults;

    event VaultCreated(address indexed vault, bytes32 indexed pkHash, bytes32 pubSeed, address indexed creator);

    error LengthMismatch();
    error ZeroAddress();

    constructor(address reserve_, address[] memory assets, uint256[] memory caps) {
        if (reserve_ == address(0)) revert ZeroAddress();
        if (assets.length != caps.length) revert LengthMismatch();
        implementation = address(new PermafrostVault());
        reserve = reserve_;
        for (uint256 i; i < assets.length; ++i) {
            capOf[assets[i]] = caps[i];
            listedAssets.push(assets[i]);
        }
    }

    function vaultCount() external view returns (uint256) {
        return vaults.length;
    }

    function listedAssetCount() external view returns (uint256) {
        return listedAssets.length;
    }

    /// @notice Create the vault for a first public key. Idempotent in effect: a second call for the same key reverts.
    function createVault(bytes32 pubSeed, bytes32[67] calldata pk) external returns (address vault) {
        bytes32 h = WotsVerifier.pkHash(pubSeed, pk);
        address impl = implementation;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000000000000000000000)
            mstore(add(ptr, 0x14), shl(0x60, impl))
            mstore(add(ptr, 0x28), 0x5af43d82803e903d91602b57fd5bf30000000000000000000000000000000000)
            vault := create2(0, ptr, 0x37, h)
        }
        if (vault == address(0)) revert ZeroAddress();
        PermafrostVault(payable(vault)).initialize(h, pubSeed);
        isVault[vault] = true;
        vaults.push(vault);
        emit VaultCreated(vault, h, pubSeed, msg.sender);
    }

    /// @notice CREATE2 address of the vault whose first key hashes to `pkHash`.
    function predict(bytes32 pkHash) public view returns (address) {
        bytes32 initHash = keccak256(
            abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, hex"5af43d82803e903d91602b57fd5bf3")
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), pkHash, initHash)))));
    }
}
