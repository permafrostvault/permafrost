// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {PermafrostFactory} from "../src/PermafrostFactory.sol";
import {PermafrostVault} from "../src/PermafrostVault.sol";
import {PermafrostReserve} from "../src/PermafrostReserve.sol";
import {IWETH9, ISwapRouter02} from "../src/Interfaces.sol";
import {WotsSigner, VerifierHarness, MockERC20, NoReturnToken, MockWETH, MockRouter} from "./Helpers.sol";

contract Reenter {
    PermafrostVault public vault;
    bytes32 public next;
    bytes32[67] public sig;
    bool public tried;
    bool public blocked;

    function arm(PermafrostVault v, bytes32 n, bytes32[67] memory s) external {
        vault = v;
        next = n;
        sig = s;
    }

    receive() external payable {
        if (tried) return;
        tried = true;
        bytes32[67] memory s = sig;
        try vault.withdraw(address(0), address(this), 1 ether, next, s) {} catch (bytes memory err) {
            blocked = bytes4(err) == PermafrostVault.Reentrancy.selector;
        }
    }
}

contract PermafrostTest is Test {
    using WotsSigner for WotsSigner.Key;

    PermafrostFactory factory;
    PermafrostReserve reserve;
    PermafrostVault vault;
    VerifierHarness harness;
    MockERC20 usd;
    NoReturnToken nrt;
    MockWETH weth;
    MockRouter router;
    bytes32 constant PUB = keccak256("test.pubseed");
    address alice = address(0xA11CE);
    address relayer = address(0xBEEF);

    function key(uint256 i) internal pure returns (WotsSigner.Key memory) {
        return WotsSigner.Key({pubSeed: PUB, keySeed: keccak256(abi.encode("test.key", i))});
    }

    function setUp() public {
        weth = new MockWETH();
        router = new MockRouter();
        reserve = new PermafrostReserve(ISwapRouter02(address(router)), IWETH9(address(weth)));
        usd = new MockERC20("USD");
        nrt = new NoReturnToken();
        address[] memory a = new address[](3);
        uint256[] memory c = new uint256[](3);
        (a[0], c[0]) = (address(0), 10 ether);
        (a[1], c[1]) = (address(usd), 10_000e18);
        (a[2], c[2]) = (address(nrt), 1_000e18);
        factory = new PermafrostFactory(address(reserve), a, c);
        harness = new VerifierHarness();
        vault = PermafrostVault(payable(factory.createVault(PUB, key(0).pk())));
        vm.deal(alice, 100 ether);
        vm.prank(alice);
        (bool ok,) = address(vault).call{value: 5 ether}("");
        assertTrue(ok);
    }

    function _withdraw(uint256 k, address asset, address to, uint256 amount) internal returns (uint256 gasUsed) {
        bytes32 next = key(k + 1).pkHash();
        bytes32 d = vault.withdrawDigest(asset, to, amount, vault.nonce(), next);
        bytes32[67] memory sig = key(k).sign(d);
        uint256 g = gasleft();
        vm.prank(relayer);
        vault.withdraw(asset, to, amount, next, sig);
        gasUsed = g - gasleft();
    }

    // ------------------------------------------------------------------ verifier

    function test_validSignatureVerifies() public view {
        bytes32 m = keccak256("hello");
        assertEq(harness.pkHashFromSig(m, key(0).sign(m), PUB), key(0).pkHash());
    }

    function test_digitsChecksum() public view {
        uint8[67] memory d = harness.digits(bytes32(0)); // all zero digits -> checksum 960 = 0x3C0
        assertEq(d[64], 3);
        assertEq(d[65], 12);
        assertEq(d[66], 0);
        d = harness.digits(bytes32(type(uint256).max)); // all 15 -> checksum 0
        assertEq(uint256(d[64]) + d[65] + d[66], 0);
    }

    /// Every single-bit flip of all 67 x 256 signature bits fails.
    function test_everySigBitFlipFails() public view {
        bytes32 m = keccak256("bitflip");
        bytes32[67] memory sig = key(0).sign(m);
        bytes32 want = key(0).pkHash();
        for (uint256 i; i < 67; ++i) {
            bytes32 orig = sig[i];
            for (uint256 b; b < 256; ++b) {
                sig[i] = orig ^ bytes32(uint256(1) << b);
                assertTrue(harness.pkHashFromSig(m, sig, PUB) != want);
            }
            sig[i] = orig;
        }
    }

    function test_everyMsgBitFlipFails() public view {
        bytes32 m = keccak256("bitflip");
        bytes32[67] memory sig = key(0).sign(m);
        bytes32 want = key(0).pkHash();
        for (uint256 b; b < 256; ++b) {
            assertTrue(harness.pkHashFromSig(m ^ bytes32(uint256(1) << b), sig, PUB) != want);
        }
    }

    /// Flipping any bit of the public seed or of the stored pkHash fails.
    function test_everyPkBitFlipFails() public view {
        bytes32 m = keccak256("bitflip");
        bytes32[67] memory sig = key(0).sign(m);
        bytes32 want = key(0).pkHash();
        for (uint256 b; b < 256; ++b) {
            bytes32 flip = bytes32(uint256(1) << b);
            assertTrue(harness.pkHashFromSig(m, sig, PUB ^ flip) != want);
            assertTrue(harness.pkHashFromSig(m, sig, PUB) != want ^ flip);
        }
    }

    /// Checksum attack: raise message digits by walking their chains forward (no secret needed); the checksum
    /// digits drop, which would need walking a chain backwards, so the forged signature fails.
    function test_checksumAttackFails() public view {
        bytes32 m = keccak256("pay alice 1");
        bytes32[67] memory sig = key(0).sign(m);
        uint8[67] memory d = harness.digits(m);
        bytes32 forged = m;
        uint256 raised;
        for (uint256 i; i < 64 && raised < 8; ++i) {
            if (d[i] < 15) {
                sig[i] = WotsSigner.chain(sig[i], i, d[i], d[i] + 1, PUB);
                forged = bytes32(uint256(forged) + (uint256(1) << (252 - 4 * i)));
                raised++;
            }
        }
        assertTrue(forged != m);
        assertTrue(harness.pkHashFromSig(forged, sig, PUB) != key(0).pkHash());
    }

    // ------------------------------------------------------------------ factory

    function test_createPredictAndFrontRun() public {
        bytes32 h = key(7).pkHash();
        address predicted = factory.predict(h);
        assertEq(predicted.code.length, 0);
        address v = factory.createVault(PUB, key(7).pk());
        assertEq(v, predicted);
        assertEq(PermafrostVault(payable(v)).pkHash(), h);
        assertTrue(factory.isVault(v));
        assertEq(factory.vaultCount(), 2);
        bytes32[67] memory pk7 = key(7).pk();
        vm.expectRevert(); // same first key -> same CREATE2 address -> fails
        factory.createVault(PUB, pk7);
        vm.expectRevert(PermafrostVault.AlreadyInitialized.selector);
        PermafrostVault(payable(v)).initialize(bytes32(uint256(1)), PUB);
        address impl = factory.implementation();
        vm.expectRevert(PermafrostVault.AlreadyInitialized.selector);
        PermafrostVault(payable(impl)).initialize(bytes32(uint256(1)), PUB);
    }

    // ------------------------------------------------------------------ withdraw / keys

    function test_withdrawEthAndFee() public {
        address bob = address(0xB0B);
        uint256 gasW = _withdraw(0, address(0), bob, 1 ether);
        assertEq(bob.balance, 1 ether - 0.002 ether);
        assertEq(address(reserve).balance, 0.002 ether);
        assertEq(vault.nonce(), 1);
        assertEq(vault.pkHash(), key(1).pkHash());
        console2.log("gas withdraw ETH (calldata excluded)", gasW);
    }

    function test_feeMath(uint96 amount) public {
        vm.assume(amount > 0 && amount <= 5 ether);
        address bob = address(0xB0B);
        _withdraw(0, address(0), bob, amount);
        uint256 fee = (uint256(amount) * 20) / 10_000;
        assertEq(address(reserve).balance, fee);
        assertEq(bob.balance, amount - fee);
    }

    function test_reusedKeyFails() public {
        bytes32 next = key(1).pkHash();
        bytes32 d = vault.withdrawDigest(address(0), alice, 1 ether, 0, next);
        bytes32[67] memory sig = key(0).sign(d);
        vault.withdraw(address(0), alice, 1 ether, next, sig);
        vm.expectRevert(PermafrostVault.BadNextKey.selector); // same tx replayed: its nextPkHash is now the current key
        vault.withdraw(address(0), alice, 1 ether, next, sig);
        // key 0 signing a fresh message at nonce 1 also fails: the vault now expects key 1
        bytes32 d2 = vault.withdrawDigest(address(0), alice, 1 ether, 1, key(2).pkHash());
        bytes32[67] memory sig2 = key(0).sign(d2);
        bytes32 n2 = key(2).pkHash();
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), alice, 1 ether, n2, sig2);
    }

    function test_wrongNonceFails() public {
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.withdrawDigest(address(0), alice, 1 ether, 1, next));
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), alice, 1 ether, next, sig);
    }

    function test_wrongChainFails() public {
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.withdrawDigest(address(0), alice, 1 ether, 0, next));
        vm.chainId(1);
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), alice, 1 ether, next, sig);
    }

    function test_signatureBindsRecipientAndAmount() public {
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.withdrawDigest(address(0), alice, 1 ether, 0, next));
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), relayer, 1 ether, next, sig);
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), alice, 2 ether, next, sig);
        vm.expectRevert(PermafrostVault.BadSignature.selector);
        vault.withdraw(address(0), alice, 1 ether, key(9).pkHash(), sig);
    }

    function test_badNextKeyRejected() public {
        bytes32 cur = vault.pkHash();
        bytes32[67] memory sig = key(0).sign(vault.withdrawDigest(address(0), alice, 1 ether, 0, cur));
        vm.expectRevert(PermafrostVault.BadNextKey.selector);
        vault.withdraw(address(0), alice, 1 ether, cur, sig);
        vm.expectRevert(PermafrostVault.BadNextKey.selector);
        vault.withdraw(address(0), alice, 1 ether, bytes32(0), sig);
    }

    function test_rotate() public {
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.rotateDigest(0, next));
        uint256 g = gasleft();
        vault.rotate(next, sig);
        console2.log("gas rotate (calldata excluded)", g - gasleft());
        assertEq(vault.pkHash(), next);
        assertEq(vault.nonce(), 1);
        assertEq(address(vault).balance, 5 ether); // no spend, no fee
        _withdraw(1, address(0), alice, 1 ether); // key 1 now works
        assertEq(vault.nonce(), 2);
    }

    function test_manySequentialSpends() public {
        for (uint256 k; k < 5; ++k) _withdraw(k, address(0), alice, 0.1 ether);
        assertEq(vault.nonce(), 5);
        assertEq(vault.pkHash(), key(5).pkHash());
    }

    // ------------------------------------------------------------------ tokens, caps

    function test_tokenDepositWithdraw() public {
        usd.mint(alice, 1_000e18);
        vm.startPrank(alice);
        usd.approve(address(vault), 1_000e18);
        vault.depositToken(address(usd), 1_000e18);
        vm.stopPrank();
        _withdraw(0, address(usd), alice, 500e18);
        assertEq(usd.balanceOf(alice), 500e18 - 1e18);
        assertEq(usd.balanceOf(address(reserve)), 1e18);
    }

    function test_noReturnValueToken() public {
        nrt.mint(alice, 100e18);
        vm.startPrank(alice);
        nrt.approve(address(vault), 100e18);
        vault.depositToken(address(nrt), 100e18);
        vm.stopPrank();
        assertEq(nrt.balanceOf(address(vault)), 100e18);
        _withdraw(0, address(nrt), alice, 50e18);
        assertEq(nrt.balanceOf(alice), 50e18 - 0.1e18);
        bytes32 next = key(2).pkHash();
        bytes32[67] memory sig = key(1).sign(vault.withdrawDigest(address(nrt), alice, 500e18, 1, next));
        vm.expectRevert(); // more than the vault holds: the no-return token reverts, the vault bubbles it
        vault.withdraw(address(nrt), alice, 500e18, next, sig);
    }

    function test_caps() public {
        vm.prank(alice);
        (bool ok,) = address(vault).call{value: 6 ether}(""); // 5 + 6 > 10
        assertFalse(ok);
        vm.prank(alice);
        (ok,) = address(vault).call{value: 5 ether}(""); // exactly 10
        assertTrue(ok);
        usd.mint(alice, 20_000e18);
        vm.startPrank(alice);
        usd.approve(address(vault), 20_000e18);
        vm.expectRevert(PermafrostVault.CapExceeded.selector);
        vault.depositToken(address(usd), 10_001e18);
        MockERC20 other = new MockERC20("X");
        vm.expectRevert(PermafrostVault.AssetNotListed.selector);
        vault.depositToken(address(other), 1);
        vm.stopPrank();
        // unlisted tokens sent directly can still be withdrawn
        other.mint(address(vault), 7e18);
        _withdraw(0, address(other), alice, 7e18);
        assertEq(other.balanceOf(alice), 7e18 - 0.014e18);
    }

    function test_reentrancyBlocked() public {
        Reenter r = new Reenter();
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.withdrawDigest(address(0), address(r), 1 ether, 0, next));
        bytes32 next2 = key(2).pkHash();
        r.arm(vault, next2, key(1).sign(vault.withdrawDigest(address(0), address(r), 1 ether, 1, next2)));
        vault.withdraw(address(0), address(r), 1 ether, next, sig);
        assertTrue(r.tried());
        assertTrue(r.blocked());
        assertEq(vault.nonce(), 1);
    }

    // ------------------------------------------------------------------ recovery

    function _setRecovery(address rec) internal {
        bytes32 next = key(1).pkHash();
        bytes32[67] memory sig = key(0).sign(vault.setRecoveryDigest(rec, 0, next));
        vault.setRecovery(rec, next, sig);
    }

    function test_recoveryOffByDefault() public {
        assertEq(vault.recovery(), address(0));
        vm.expectRevert(PermafrostVault.NotRecovery.selector);
        vault.startRecovery();
    }

    function test_recoveryStartFinish() public {
        address rec = address(0x5AFE);
        _setRecovery(rec);
        vm.prank(rec);
        vault.startRecovery();
        vm.prank(rec);
        vm.expectRevert(PermafrostVault.RecoveryNotReady.selector);
        vault.finishRecovery(address(0));
        vm.warp(block.timestamp + 30 days);
        vm.prank(rec);
        vault.finishRecovery(address(0));
        assertEq(rec.balance, 5 ether);
    }

    function test_recoveryCancelledByAnyPqSignature() public {
        address rec = address(0x5AFE);
        _setRecovery(rec);
        vm.prank(rec);
        vault.startRecovery();
        vm.warp(block.timestamp + 29 days);
        _withdraw(1, address(0), alice, 0.1 ether); // any signed action cancels
        assertEq(vault.recoveryStartedAt(), 0);
        vm.warp(block.timestamp + 2 days);
        vm.prank(rec);
        vm.expectRevert(PermafrostVault.RecoveryNotReady.selector);
        vault.finishRecovery(address(0));
        // explicit cancel path
        vm.prank(rec);
        vault.startRecovery();
        bytes32 next = key(3).pkHash();
        bytes32[67] memory sig = key(2).sign(vault.cancelRecoveryDigest(2, next));
        vault.cancelRecovery(next, sig);
        assertEq(vault.recoveryStartedAt(), 0);
        // and the signer can switch recovery off again
        bytes32 next4 = key(4).pkHash();
        bytes32[67] memory sig4 = key(3).sign(vault.setRecoveryDigest(address(0), 3, next4));
        vault.setRecovery(address(0), next4, sig4);
        vm.prank(rec);
        vm.expectRevert(PermafrostVault.NotRecovery.selector);
        vault.startRecovery();
    }

    // ------------------------------------------------------------------ reserve

    function test_reserveBuyAndBurnOffUntilTokenSet() public {
        _withdraw(0, address(0), alice, 1 ether);
        vm.expectRevert(PermafrostReserve.BuyAndBurnNotLive.selector);
        reserve.buyAndBurn(0, 1, 0);
        MockERC20 pfrost = new MockERC20("PFROST");
        bytes[] memory paths = new bytes[](1);
        paths[0] = abi.encodePacked(address(weth), uint24(3000), address(pfrost));
        vm.prank(alice);
        vm.expectRevert(PermafrostReserve.OnlyDeployer.selector);
        reserve.setToken(address(pfrost), paths);
        reserve.setToken(address(pfrost), paths);
        vm.expectRevert(PermafrostReserve.TokenAlreadySet.selector);
        reserve.setToken(address(pfrost), paths);
        uint256 out = reserve.buyAndBurn(0, type(uint256).max, 0);
        assertEq(out, 0.004 ether);
        assertEq(pfrost.balanceOf(reserve.DEAD()), 0.004 ether);
        assertEq(address(reserve).balance, 0);
        vm.expectRevert(PermafrostReserve.Cooldown.selector);
        reserve.buyAndBurn(0, 1, 0);
    }

    function test_reserveRejectsPathNotEndingAtToken() public {
        MockERC20 pfrost = new MockERC20("PFROST");
        bytes[] memory paths = new bytes[](1);
        paths[0] = abi.encodePacked(address(pfrost), uint24(3000), address(weth));
        vm.expectRevert(PermafrostReserve.BadPath.selector);
        reserve.setToken(address(pfrost), paths);
    }
}
