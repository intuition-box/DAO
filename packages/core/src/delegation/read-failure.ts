import {
  BaseError,
  ContractFunctionZeroDataError,
  ExecutionRevertedError,
  RawContractError,
} from "viem";

/**
 * Whether a failed read is the contract's own answer, a revert or no data at
 * all, and not a failure of the node or of the network. An enforcer from
 * before the DAO's tree answers this way when asked for the tree's settings;
 * a node that fails says nothing of the enforcer, so its error stands.
 *
 * A revert is told by what the node said (`ExecutionRevertedError`) or by the
 * failed call of a multicall (`RawContractError`), never by
 * `ContractFunctionRevertedError`: viem gives that one to a node's internal
 * error (JSON-RPC -32603) too.
 */
export const isTheContractsAnswer = (error: unknown): boolean =>
  error instanceof BaseError &&
  error.walk(
    (e) =>
      e instanceof ExecutionRevertedError ||
      e instanceof RawContractError ||
      e instanceof ContractFunctionZeroDataError,
  ) !== null;
