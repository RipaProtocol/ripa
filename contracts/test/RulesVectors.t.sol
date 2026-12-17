// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {RipaRules} from "../src/libraries/RipaRules.sol";

/// @notice RipaRules on chain and rules.ts in the SDK give the same answers on shared vectors
///         (packages/sdk/scripts/rules-vectors.mjs writes them).
contract RulesVectorsTest is Test {
    struct Case {
        int256 center;
        int256 half;
        int256 lower;
        bool more0;
        bool out;
        uint256 preset;
        uint256 side;
        int256 spacing;
        int256 spot;
        int256 tick;
        int256 upper;
        uint256 vol;
    }

    function test_rangesAgreeWithTheSdk() public view {
        string memory json = vm.readFile("test/vectors/rules.json");
        for (uint256 i; i < 300; i++) {
            string memory k = string.concat(".cases[", vm.toString(i), "]");
            RipaRules.Preset memory p = RipaRules.preset(uint8(vm.parseJsonUint(json, string.concat(k, ".preset"))));
            int24 spacing = int24(vm.parseJsonInt(json, string.concat(k, ".spacing")));
            uint256 vol = vm.parseJsonUint(json, string.concat(k, ".vol"));
            int24 half = RipaRules.halfWidth(p, vol, spacing);
            assertEq(half, int24(vm.parseJsonInt(json, string.concat(k, ".half"))), "half");
            (int24 l, int24 u, uint8 s) = RipaRules.range(
                p,
                int24(vm.parseJsonInt(json, string.concat(k, ".center"))),
                int24(vm.parseJsonInt(json, string.concat(k, ".spot"))),
                spacing,
                half,
                vm.parseJsonBool(json, string.concat(k, ".more0"))
            );
            assertEq(l, int24(vm.parseJsonInt(json, string.concat(k, ".lower"))), "lower");
            assertEq(u, int24(vm.parseJsonInt(json, string.concat(k, ".upper"))), "upper");
            assertEq(s, uint8(vm.parseJsonUint(json, string.concat(k, ".side"))), "side");
            bool out = RipaRules.outOfPlace(p, int24(vm.parseJsonInt(json, string.concat(k, ".tick"))), l, u, s);
            assertEq(out, vm.parseJsonBool(json, string.concat(k, ".out")), "out of place");
        }
    }

    function test_volatilityAgreesWithTheSdk() public view {
        string memory json = vm.readFile("test/vectors/rules.json");
        for (uint256 i; i < 40; i++) {
            string memory k = string.concat(".vols[", vm.toString(i), "]");
            string[] memory raw = vm.parseJsonStringArray(json, string.concat(k, ".cum"));
            int56[] memory cum = new int56[](raw.length);
            for (uint256 j; j < raw.length; j++) cum[j] = int56(vm.parseInt(raw[j]));
            uint32 step = uint32(vm.parseJsonUint(json, string.concat(k, ".step")));
            assertEq(RipaRules.volatility(cum, step), vm.parseJsonUint(json, string.concat(k, ".vol")));
        }
    }
}
