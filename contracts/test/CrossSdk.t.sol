// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {PermafrostFactory} from "../src/PermafrostFactory.sol";
import {PermafrostVault} from "../src/PermafrostVault.sol";
import {PermafrostReserve} from "../src/PermafrostReserve.sol";
import {IWETH9, ISwapRouter02} from "../src/Interfaces.sol";
import {MockWETH, MockRouter} from "./Helpers.sol";

/// Cross-test: keys, signatures, digests and the CREATE2 address come from the TypeScript SDK (sdk/bin/ffi.mjs via
/// vm.ffi) and are checked by the Solidity contracts.
contract CrossSdkTest is Test {
    string constant SEED = "0x7e3f0c55a1d2b4e6f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70";
    PermafrostFactory factory;
    address alice = address(0xA11CE);

    function ffi(string memory cmd, string[] memory args) internal returns (bytes memory) {
        string[] memory c = new string[](3 + args.length);
        c[0] = "node";
        c[1] = "../sdk/bin/ffi.mjs";
        c[2] = cmd;
        for (uint256 i; i < args.length; ++i) c[3 + i] = args[i];
        return vm.ffi(c);
    }

    function setUp() public {
        PermafrostReserve reserve =
            new PermafrostReserve(ISwapRouter02(address(new MockRouter())), IWETH9(address(new MockWETH())));
        address[] memory a = new address[](1);
        uint256[] memory c = new uint256[](1);
        c[0] = 10 ether;
        factory = new PermafrostFactory(address(reserve), a, c);
    }

    function test_sdkKeysSignaturesAndAddressWorkOnChain() public {
        string[] memory args = new string[](2);
        (args[0], args[1]) = (SEED, "0");
        (bytes32 pubSeed, bytes32[67] memory pk, bytes32 pkHash) =
            abi.decode(ffi("keyinfo", args), (bytes32, bytes32[67], bytes32));

        string[] memory p = new string[](3);
        (p[0], p[1], p[2]) = (vm.toString(address(factory)), vm.toString(factory.implementation()), vm.toString(pkHash));
        address sdkPredicted = abi.decode(ffi("predict", p), (address));
        assertEq(sdkPredicted, factory.predict(pkHash), "SDK CREATE2 address");

        PermafrostVault v = PermafrostVault(payable(factory.createVault(pubSeed, pk)));
        assertEq(address(v), sdkPredicted);
        assertEq(v.pkHash(), pkHash, "SDK pkHash");
        vm.deal(address(v), 3 ether);

        for (uint256 n; n < 3; ++n) {
            string[] memory w = new string[](7);
            (w[0], w[1], w[2], w[3]) = (SEED, vm.toString(block.chainid), vm.toString(address(v)), vm.toString(address(0)));
            (w[4], w[5], w[6]) = (vm.toString(alice), "500000000000000000", vm.toString(n));
            (bytes32 next, bytes32[67] memory sig, bytes32 digest) =
                abi.decode(ffi("sign-withdraw", w), (bytes32, bytes32[67], bytes32));
            assertEq(digest, v.withdrawDigest(address(0), alice, 0.5 ether, n, next), "SDK digest");
            v.withdraw(address(0), alice, 0.5 ether, next, sig);
            assertEq(v.nonce(), n + 1);
        }
        assertEq(alice.balance, 3 * (0.5 ether - 0.001 ether));

        string[] memory r = new string[](4);
        (r[0], r[1], r[2], r[3]) = (SEED, vm.toString(block.chainid), vm.toString(address(v)), "3");
        (bytes32 nextR, bytes32[67] memory sigR, bytes32 dR) = abi.decode(ffi("sign-rotate", r), (bytes32, bytes32[67], bytes32));
        assertEq(dR, v.rotateDigest(3, nextR));
        v.rotate(nextR, sigR);
        assertEq(v.pkHash(), nextR);
    }
}
