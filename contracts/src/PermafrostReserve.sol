// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, IWETH9, ISwapRouter02, SafeTransfer} from "./Interfaces.sol";

/// @title PermafrostReserve
/// @notice Receives the 0.20 % withdrawal fee from every Permafrost vault (ETH and tokens). Fees only accumulate until
/// the deployer sets the $PFROST token address ONCE, together with fixed swap paths that end at $PFROST. After that,
/// anyone can call buyAndBurn: the fee asset is swapped through the Robinhood Chain Uniswap router (SwapRouter02) and
/// the tokens go straight to 0x...dEaD. Until then buyAndBurn reverts with BuyAndBurnNotLive.
/// @dev There is no withdraw function. The only way value leaves is a swap whose recipient is the dead address.
contract PermafrostReserve {
    using SafeTransfer for IERC20;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant BURN_COOLDOWN = 1 hours;

    ISwapRouter02 public immutable router;
    IWETH9 public immutable weth;
    address public immutable deployer;

    address public token; // $PFROST, zero until launch
    bytes[] public paths; // Uniswap v3 paths, each ends at `token`; fixed at setToken
    uint256 public lastBurnAt;
    uint256 public burnCount;
    uint256 private _lock = 1;

    event TokenSet(address indexed token, uint256 pathCount);
    event BoughtAndBurned(address indexed caller, address indexed assetIn, uint256 amountIn, uint256 tokenOut);
    event Received(address indexed from, uint256 amount);

    error BuyAndBurnNotLive();
    error OnlyDeployer();
    error TokenAlreadySet();
    error BadPath();
    error Cooldown();
    error NothingToBurn();
    error Reentrancy();
    error ZeroAddress();

    constructor(ISwapRouter02 router_, IWETH9 weth_) {
        if (address(router_) == address(0) || address(weth_) == address(0)) revert ZeroAddress();
        router = router_;
        weth = weth_;
        deployer = msg.sender;
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    /// @notice One-time switch-on. Each path is a Uniswap v3 path (token, fee, token, ...) that ends at `token_`.
    function setToken(address token_, bytes[] calldata paths_) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        if (token != address(0)) revert TokenAlreadySet();
        if (token_ == address(0)) revert ZeroAddress();
        if (paths_.length == 0) revert BadPath();
        for (uint256 i; i < paths_.length; ++i) {
            bytes calldata p = paths_[i];
            if (p.length < 43 || (p.length - 20) % 23 != 0) revert BadPath();
            if (address(bytes20(p[p.length - 20:])) != token_) revert BadPath();
            paths.push(p);
        }
        token = token_;
        emit TokenSet(token_, paths_.length);
    }

    function isLive() external view returns (bool) {
        return token != address(0);
    }

    function pathCount() external view returns (uint256) {
        return paths.length;
    }

    /// @notice Swap up to `amountIn` of the first asset of path `i` into $PFROST and send it to the dead address.
    /// ETH held by the reserve is wrapped first when the path starts at WETH. Anyone can call, once per hour.
    function buyAndBurn(uint256 i, uint256 amountIn, uint256 minOut) external returns (uint256 out) {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        if (token == address(0)) revert BuyAndBurnNotLive();
        if (lastBurnAt != 0 && block.timestamp < lastBurnAt + BURN_COOLDOWN) revert Cooldown();
        bytes memory p = paths[i];
        address assetIn;
        assembly ("memory-safe") {
            assetIn := shr(96, mload(add(p, 32)))
        }
        if (assetIn == address(weth) && address(this).balance != 0) weth.deposit{value: address(this).balance}();
        uint256 bal = IERC20(assetIn).balanceOf(address(this));
        if (amountIn > bal) amountIn = bal;
        if (amountIn == 0) revert NothingToBurn();

        lastBurnAt = block.timestamp;
        burnCount += 1;
        IERC20(assetIn).safeApprove(address(router), amountIn);
        out = router.exactInput(
            ISwapRouter02.ExactInputParams({path: p, recipient: DEAD, amountIn: amountIn, amountOutMinimum: minOut})
        );
        IERC20(assetIn).safeApprove(address(router), 0);
        emit BoughtAndBurned(msg.sender, assetIn, amountIn, out);
        _lock = 1;
    }
}
