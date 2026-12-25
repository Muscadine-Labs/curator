import { parseAbi } from 'viem';

/**
 * Midnight adapter: settings, and the timelock queue it keeps apart from the vault's
 * (morpho-org/vault-v2 `src/adapters/midnight/interfaces/IMidnightAdapter.sol`; every selector is in
 * the deployed Base adapters).
 */
export const midnightAdapterAbi = parseAbi([
  'function midnight() view returns (address)',
  'function parentVault() view returns (address)',
  'function maxTtm() view returns (uint256)',
  'function maxMarkets() view returns (uint256)',
  'function minNetBuyRate() view returns (uint256)',
  'function maxNetSellRate() view returns (uint256)',
  'function timelock(bytes4 selector) view returns (uint256)',
  'function abdicated(bytes4 selector) view returns (bool)',
  'function executableAt(bytes data) view returns (uint256)',
  'function multicall(bytes[] data)',
  'function submit(bytes data)',
  'function revoke(bytes data)',
  'function increaseMaxTtm(uint256 newMaxTtm)',
  'function increaseMaxMarkets(uint256 newMaxMarkets)',
  'function decreaseMinNetBuyRate(uint256 newMinNetBuyRate)',
  'function increaseMaxNetSellRate(uint256 newMaxNetSellRate)',
  'function increaseShortfallAllowance(uint256 allowanceIncrease)',
  'function setForceSellable(bytes32 marketId)',
  'function forceRemove(bytes32 marketId)',
  'function setSkimRecipient(address newSkimRecipient)',
  'function increaseTimelock(bytes4 selector, uint256 newDuration)',
  'function decreaseTimelock(bytes4 selector, uint256 newDuration)',
  'function abdicate(bytes4 selector)',
]);
