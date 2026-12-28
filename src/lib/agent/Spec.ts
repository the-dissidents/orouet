import { ClusterKinds, ContainerTypes } from "../Schema.ts";
import { InsertableContainerTypes } from "../component/documentview/Structure.ts";
import type { AgentErrorCode } from "./bindings/ErrorCode.ts";

export const AgentProtocolVersion = 1;

export const AgentErrorCodes: readonly AgentErrorCode[] = [
    'invalid_request',
    'invalid_edit',
    'stale_base',
    'no_document',
    'unknown_revision',
    'unknown_cluster',
    'ambiguous_cluster',
    'no_matches',
    'app_unavailable',
    'internal',
];

export const AgentSpec = {
    protocolVersion: AgentProtocolVersion,
    leafKinds: ClusterKinds,
    containerTypes: ContainerTypes,
    insertableContainerTypes: InsertableContainerTypes,
    errorCodes: AgentErrorCodes,
} as const;

export type AgentSpec = typeof AgentSpec;
