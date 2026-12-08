// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {WotsVerifier} from "../src/WotsVerifier.sol";

/// Reference WOTS+ signer written plainly in Solidity (tests only). Mirrors docs/SPEC.md and sdk/src/wots.ts.
library WotsSigner {
    struct Key {
        bytes32 pubSeed;
        bytes32 keySeed;
    }

    function sk(Key memory k, uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(k.keySeed, uint8(i)));
    }

    function chain(bytes32 x, uint256 i, uint256 from, uint256 to, bytes32 pubSeed) internal pure returns (bytes32) {
        for (uint256 j = from; j < to; ++j) {
            bytes32 m = keccak256(abi.encode(pubSeed, (i << 8) | j));
            x = keccak256(abi.encode(pubSeed, x ^ m));
        }
        return x;
    }

    function pk(Key memory k) internal pure returns (bytes32[67] memory out) {
        for (uint256 i; i < 67; ++i) out[i] = chain(sk(k, i), i, 0, 15, k.pubSeed);
    }

    function pkHash(Key memory k) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(k.pubSeed, pk(k)));
    }

    function sign(Key memory k, bytes32 msgHash) internal pure returns (bytes32[67] memory sig) {
        uint8[67] memory d = WotsVerifier.digits(msgHash);
        for (uint256 i; i < 67; ++i) sig[i] = chain(sk(k, i), i, 0, d[i], k.pubSeed);
    }
}

/// Exposes the calldata-only library to tests.
contract VerifierHarness {
    function pkHashFromSig(bytes32 msgHash, bytes32[67] calldata sig, bytes32 pubSeed) external pure returns (bytes32) {
        return WotsVerifier.pkHashFromSig(msgHash, sig, pubSeed);
    }

    function digits(bytes32 msgHash) external pure returns (uint8[67] memory) {
        return WotsVerifier.digits(msgHash);
    }
}

contract MockERC20 {
    string public symbol;
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory s) {
        symbol = s;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// USDT-style token: transfer/transferFrom/approve return nothing.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external {
        allowance[msg.sender][s] = a;
    }

    function transfer(address to, uint256 a) external {
        require(balanceOf[msg.sender] >= a, "bal");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
    }

    function transferFrom(address f, address to, uint256 a) external {
        require(balanceOf[f] >= a && allowance[f][msg.sender] >= a, "bal");
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
    }
}

contract MockWETH {
    mapping(address => uint256) public balanceOf;

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// Router stand-in: pulls amountIn of the path's first token, pays 2x of the last token to the recipient.
contract MockRouter {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata p) external payable returns (uint256 out) {
        address tin = address(bytes20(p.path[0:20]));
        address tout = address(bytes20(p.path[p.path.length - 20:]));
        MockWETH(tin).transferFrom(msg.sender, address(this), p.amountIn);
        out = p.amountIn * 2;
        require(out >= p.amountOutMinimum, "slippage");
        MockERC20(tout).mint(p.recipient, out);
    }
}
