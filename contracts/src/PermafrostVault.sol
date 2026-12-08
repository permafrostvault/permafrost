// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, IPermafrostFactory, SafeTransfer} from "./Interfaces.sol";
import {WotsVerifier} from "./WotsVerifier.sol";

/// @title PermafrostVault
/// @notice One vault per user (an EIP-1167 clone made by PermafrostFactory with CREATE2, salt = first pkHash).
/// Funds leave only with a WOTS+ one-time signature. Every spend names the hash of the NEXT one-time public key, so a
/// key signs exactly once and the vault address never changes. Anyone may submit the transaction: the signature binds
/// asset, recipient, amount, nonce, chain and vault, so a relayer or front-runner can only perform the same transfer.
/// @dev No admin, no upgrade, no arbitrary call. The ECDSA account that submits a transaction has no power here.
contract PermafrostVault {
    using SafeTransfer for IERC20;

    uint256 public constant FEE_BPS = 20; // 0.20 % of each withdrawal goes to PermafrostReserve
    uint256 public constant RECOVERY_DELAY = 30 days;
    bytes32 public constant DOMAIN_TYPEHASH = keccak256("Permafrost.Vault(uint256 chainId,address vault)");
    bytes32 public constant WITHDRAW_TYPEHASH =
        keccak256("Permafrost.Withdraw(address asset,address to,uint256 amount,uint256 nonce,bytes32 nextPkHash)");
    bytes32 public constant ROTATE_TYPEHASH = keccak256("Permafrost.Rotate(uint256 nonce,bytes32 nextPkHash)");
    bytes32 public constant SET_RECOVERY_TYPEHASH =
        keccak256("Permafrost.SetRecovery(address recovery,uint256 nonce,bytes32 nextPkHash)");
    bytes32 public constant CANCEL_RECOVERY_TYPEHASH =
        keccak256("Permafrost.CancelRecovery(uint256 nonce,bytes32 nextPkHash)");

    IPermafrostFactory public factory;
    bytes32 public pkHash; // hash of the current one-time public key
    bytes32 public pubSeed; // public seed for the WOTS+ chain masks (fixed for the life of the vault)
    uint256 public nonce; // number of signatures consumed = index of the current one-time key
    address public recovery; // optional ECDSA recovery address, OFF (zero) by default
    uint64 public recoveryStartedAt; // 0 = no recovery pending
    uint256 private _lock;

    event Deposited(address indexed asset, address indexed from, uint256 amount);
    event Withdrawn(address indexed asset, address indexed to, uint256 amount, uint256 fee, uint256 nonce, bytes32 nextPkHash);
    event Rotated(uint256 nonce, bytes32 nextPkHash);
    event RecoverySet(address indexed recovery, uint256 nonce, bytes32 nextPkHash);
    event RecoveryStarted(address indexed recovery, uint256 readyAt);
    event RecoveryCancelled(uint256 nonce);
    event RecoveryFinished(address indexed asset, address indexed recovery, uint256 amount);

    error AlreadyInitialized();
    error BadSignature();
    error BadNextKey();
    error CapExceeded();
    error AssetNotListed();
    error Reentrancy();
    error NotRecovery();
    error RecoveryNotReady();
    error EthTransferFailed();
    error ZeroAmount();

    modifier nonReentrant() {
        if (_lock == 2) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @dev Locks the implementation itself; clones start with empty storage and are initialized by the factory.
    constructor() {
        factory = IPermafrostFactory(address(1));
    }

    /// @notice Called once by the factory in the same transaction that creates the clone.
    function initialize(bytes32 pkHash_, bytes32 pubSeed_) external {
        if (address(factory) != address(0)) revert AlreadyInitialized();
        factory = IPermafrostFactory(msg.sender);
        pkHash = pkHash_;
        pubSeed = pubSeed_;
        _lock = 1;
    }

    // ------------------------------------------------------------------ deposits

    /// @notice Plain ETH deposits. Capped per vault while the contracts are unaudited.
    receive() external payable {
        if (address(this).balance > factory.capOf(address(0))) revert CapExceeded();
        emit Deposited(address(0), msg.sender, msg.value);
    }

    /// @notice Pull a listed token (approve first). Capped per vault. Direct token transfers also work for any ERC-20
    /// but cannot be capped or announced; they are withdrawable the same way.
    function depositToken(address asset, uint256 amount) external nonReentrant {
        uint256 cap = factory.capOf(asset);
        if (cap == 0) revert AssetNotListed();
        if (amount == 0) revert ZeroAmount();
        uint256 before = IERC20(asset).balanceOf(address(this));
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
        uint256 got = IERC20(asset).balanceOf(address(this)) - before;
        if (before + got > cap) revert CapExceeded();
        emit Deposited(asset, msg.sender, got);
    }

    // ------------------------------------------------------------------ signed actions

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, block.chainid, address(this)));
    }

    function withdrawDigest(address asset, address to, uint256 amount, uint256 nonce_, bytes32 nextPkHash)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(WITHDRAW_TYPEHASH, domainSeparator(), asset, to, amount, nonce_, nextPkHash));
    }

    function rotateDigest(uint256 nonce_, bytes32 nextPkHash) public view returns (bytes32) {
        return keccak256(abi.encode(ROTATE_TYPEHASH, domainSeparator(), nonce_, nextPkHash));
    }

    function setRecoveryDigest(address recovery_, uint256 nonce_, bytes32 nextPkHash) public view returns (bytes32) {
        return keccak256(abi.encode(SET_RECOVERY_TYPEHASH, domainSeparator(), recovery_, nonce_, nextPkHash));
    }

    function cancelRecoveryDigest(uint256 nonce_, bytes32 nextPkHash) public view returns (bytes32) {
        return keccak256(abi.encode(CANCEL_RECOVERY_TYPEHASH, domainSeparator(), nonce_, nextPkHash));
    }

    /// @notice Send `amount` of `asset` (address(0) = ETH) to `to`, signed by the current one-time key.
    /// `to` receives amount minus the 0.20 % fee; the fee goes to the reserve.
    function withdraw(address asset, address to, uint256 amount, bytes32 nextPkHash, bytes32[67] calldata sig)
        external
        nonReentrant
    {
        if (amount == 0) revert ZeroAmount();
        uint256 n = nonce;
        _consume(withdrawDigest(asset, to, amount, n, nextPkHash), nextPkHash, sig);
        uint256 fee = (amount * FEE_BPS) / 10_000;
        if (fee != 0) _send(asset, factory.reserve(), fee);
        _send(asset, to, amount - fee);
        emit Withdrawn(asset, to, amount, fee, n, nextPkHash);
    }

    /// @notice Move to the next one-time key without spending (for example after a key may have leaked).
    function rotate(bytes32 nextPkHash, bytes32[67] calldata sig) external nonReentrant {
        uint256 n = nonce;
        _consume(rotateDigest(n, nextPkHash), nextPkHash, sig);
        emit Rotated(n, nextPkHash);
    }

    // ------------------------------------------------------------------ optional recovery (OFF by default)
    // Trade-off: a recovery address is an ECDSA key. Once set, someone holding it can take the funds 30 days after
    // starting recovery, unless any valid PQ signature lands on the vault in between.

    /// @notice Set (or clear with address(0)) the recovery address. Needs a PQ signature; consumes one key.
    function setRecovery(address recovery_, bytes32 nextPkHash, bytes32[67] calldata sig) external nonReentrant {
        uint256 n = nonce;
        _consume(setRecoveryDigest(recovery_, n, nextPkHash), nextPkHash, sig);
        recovery = recovery_;
        emit RecoverySet(recovery_, n, nextPkHash);
    }

    function startRecovery() external {
        if (msg.sender != recovery || recovery == address(0)) revert NotRecovery();
        recoveryStartedAt = uint64(block.timestamp);
        emit RecoveryStarted(msg.sender, block.timestamp + RECOVERY_DELAY);
    }

    /// @notice Explicit cancel. Every other signed action (withdraw, rotate, setRecovery) also cancels.
    function cancelRecovery(bytes32 nextPkHash, bytes32[67] calldata sig) external nonReentrant {
        uint256 n = nonce;
        _consume(cancelRecoveryDigest(n, nextPkHash), nextPkHash, sig);
    }

    /// @notice After the delay, the recovery address takes the whole balance of `asset`. No fee on this path.
    function finishRecovery(address asset) external nonReentrant {
        if (msg.sender != recovery || recovery == address(0)) revert NotRecovery();
        uint256 started = recoveryStartedAt;
        if (started == 0 || block.timestamp < started + RECOVERY_DELAY) revert RecoveryNotReady();
        uint256 bal = asset == address(0) ? address(this).balance : IERC20(asset).balanceOf(address(this));
        _send(asset, msg.sender, bal);
        emit RecoveryFinished(asset, msg.sender, bal);
    }

    // ------------------------------------------------------------------ internal

    function _consume(bytes32 digest, bytes32 nextPkHash, bytes32[67] calldata sig) private {
        bytes32 current = pkHash;
        if (nextPkHash == bytes32(0) || nextPkHash == current) revert BadNextKey();
        if (WotsVerifier.pkHashFromSig(digest, sig, pubSeed) != current) revert BadSignature();
        pkHash = nextPkHash;
        nonce = nonce + 1;
        if (recoveryStartedAt != 0) {
            recoveryStartedAt = 0;
            emit RecoveryCancelled(nonce - 1);
        }
    }

    function _send(address asset, address to, uint256 amount) private {
        if (amount == 0) return;
        if (asset == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert EthTransferFailed();
        } else {
            IERC20(asset).safeTransfer(to, amount);
        }
    }
}
