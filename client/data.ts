import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  addFromGithubUrlRpc,
  type AgyPermissionsState,
  agyPermissionsGrantAllRpc,
  agyPermissionsReadRpc,
  agyPermissionsSetRpc,
  checkUpdatesRpc,
  configWriteRpc,
  deployApplyRpc,
  deployPruneRpc,
  deployPullRpc,
  deployScanRpc,
  type DeploySourceStatus,
  downloadRpc,
  inspectGithubUrlRpc,
  type PluginSnapshot,
  removeSkillRpc,
  setSkillAutoUpdateRpc,
  stateReadRpc,
  stateWatchSub,
  updateSkillsRpc,
} from "../shared/contracts";
import { type PullResult, pullStatus, pullSummary } from "./pull";

export { type PullResult, pullStatus, pullSummary };

export const STATE_QUERY_KEY = ["skillsSh", "state"] as const;
export const DEPLOY_SCAN_QUERY_KEY = ["skillsSh", "deploy", "scan"] as const;
export const AGY_PERMS_QUERY_KEY = ["skillsSh", "agy", "permissions"] as const;
const DEPLOY_PULL_KEY = ["skillsSh", "deploy", "pull"] as const;

export function usePluginStateSync() {
  const queryClient = useQueryClient();
  useSubscription(stateWatchSub, {}, (snapshot) => {
    queryClient.setQueryData(STATE_QUERY_KEY, snapshot);
    void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
  });
}

export function usePluginState() {
  const readState = useRpc(stateReadRpc);
  return useQuery({
    queryKey: STATE_QUERY_KEY,
    queryFn: () => readState({}),
  });
}

export function useConfigMutation() {
  const queryClient = useQueryClient();
  const writeConfig = useRpc(configWriteRpc);
  return useMutation({
    mutationFn: writeConfig,
    onSuccess(result) {
      if (result.status === "saved") {
        queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
      } else {
        void queryClient.invalidateQueries({ queryKey: STATE_QUERY_KEY });
      }
      void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
    },
  });
}

export function useDownloadMutation() {
  const queryClient = useQueryClient();
  const download = useRpc(downloadRpc);
  return useMutation({
    mutationFn: download,
    onSuccess(result) {
      if (result.status === "downloaded") {
        queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
        void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
      }
    },
  });
}

export function useCheckUpdatesMutation() {
  const queryClient = useQueryClient();
  const checkUpdates = useRpc(checkUpdatesRpc);
  return useMutation({
    mutationFn: checkUpdates,
    onSuccess(result) {
      queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
      if (result.autoUpdated > 0) {
        void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      }
    },
  });
}

export function useApplyUpdatesMutation() {
  const queryClient = useQueryClient();
  const updateSkills = useRpc(updateSkillsRpc);
  return useMutation({
    mutationFn: updateSkills,
    onSuccess(result) {
      queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
      void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
    },
  });
}

export function useSetAutoUpdateMutation() {
  const queryClient = useQueryClient();
  const setAutoUpdate = useRpc(setSkillAutoUpdateRpc);
  return useMutation({
    mutationFn: setAutoUpdate,
    onSuccess(snapshot) {
      queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, snapshot);
    },
  });
}

export function useRemoveSkillMutation() {
  const queryClient = useQueryClient();
  const removeSkill = useRpc(removeSkillRpc);
  return useMutation({
    mutationFn: removeSkill,
    onSuccess(result) {
      queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
      void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
    },
  });
}

export function useInspectGithubUrlMutation() {
  const inspect = useRpc(inspectGithubUrlRpc);
  return useMutation({ mutationFn: inspect });
}

export function useAddFromGithubUrlMutation() {
  const queryClient = useQueryClient();
  const addFromUrl = useRpc(addFromGithubUrlRpc);
  return useMutation({
    mutationFn: addFromUrl,
    onSuccess(result) {
      if (result.status === "downloaded") {
        queryClient.setQueryData<PluginSnapshot>(STATE_QUERY_KEY, result.snapshot);
        void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
      }
    },
  });
}

export function useDeployScan(configRevision?: string) {
  const scan = useRpc(deployScanRpc);
  return useQuery({
    queryKey: [...DEPLOY_SCAN_QUERY_KEY, configRevision ?? ""],
    queryFn: () => scan({}),
    enabled: configRevision !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useDeployApplyMutation() {
  const queryClient = useQueryClient();
  const apply = useRpc(deployApplyRpc);
  return useMutation({
    mutationFn: apply,
    onSettled() {
      void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
    },
  });
}

export function useDeployPruneMutation() {
  const queryClient = useQueryClient();
  const prune = useRpc(deployPruneRpc);
  return useMutation({
    mutationFn: prune,
    onSettled() {
      void queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
    },
  });
}

export function useDeployPull(sources: readonly DeploySourceStatus[]) {
  const pullSources = useRpc(deployPullRpc);
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation({
    mutationKey: DEPLOY_PULL_KEY,
    mutationFn: async (source: string): Promise<PullResult> => {
      try {
        const [result] = (await pullSources({ sources: [source] })).results;
        return result ?? { source, ok: false, changed: false, message: "" };
      } catch (error) {
        return {
          source,
          ok: false,
          changed: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY }),
  });

  const pending = useMutationState({
    filters: { mutationKey: DEPLOY_PULL_KEY, status: "pending" },
    select: (mutation) => mutation.state.variables as string,
  });
  const finished = useMutationState({
    filters: { mutationKey: DEPLOY_PULL_KEY, status: "success" },
    select: (mutation) => mutation.state.data as PullResult,
  });

  const gitSources = sources.filter((source) => source.gitRoot !== null);
  const rootOf = (path: string) =>
    gitSources.find((source) => source.path === path)?.gitRoot ?? null;
  const busy = new Set(pending.map(rootOf));
  const latest = new Map<string | null, PullResult>();
  for (const result of finished) latest.set(rootOf(result.source), result);

  const isPulling = (source: DeploySourceStatus) =>
    source.gitRoot !== null && busy.has(source.gitRoot);
  const resultFor = (source: DeploySourceStatus) =>
    source.gitRoot !== null && !isPulling(source) ? latest.get(source.gitRoot) : undefined;

  return {
    gitSources,
    isPulling,
    resultFor,
    anyPulling: gitSources.some(isPulling),
    allPulling: gitSources.length > 0 && gitSources.every(isPulling),
    pull: (source: DeploySourceStatus) => mutateAsync(source.path),
    /** Pulls every repository that is not already pulling, all at once. */
    pullAll: () => {
      const byRoot = new Map<string, DeploySourceStatus>();
      for (const source of gitSources) {
        if (!isPulling(source) && !byRoot.has(source.gitRoot!)) byRoot.set(source.gitRoot!, source);
      }
      return Promise.all([...byRoot.values()].map((source) => mutateAsync(source.path)));
    },
  };
}

export function useAgyPermissions(configRevision?: string) {
  const readPerms = useRpc(agyPermissionsReadRpc);
  return useQuery({
    queryKey: [...AGY_PERMS_QUERY_KEY, configRevision ?? ""],
    queryFn: () => readPerms({}),
    enabled: configRevision !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useSetAgyPermissionMutation() {
  const queryClient = useQueryClient();
  const setPerm = useRpc(agyPermissionsSetRpc);
  return useMutation({
    mutationFn: setPerm,
    onSuccess(nextState) {
      queryClient.setQueriesData<AgyPermissionsState>({ queryKey: AGY_PERMS_QUERY_KEY }, nextState);
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: STATE_QUERY_KEY });
    },
  });
}

export function useGrantAllAgyPermissionsMutation() {
  const queryClient = useQueryClient();
  const grantAll = useRpc(agyPermissionsGrantAllRpc);
  return useMutation({
    mutationFn: grantAll,
    onSuccess(nextState) {
      queryClient.setQueriesData<AgyPermissionsState>({ queryKey: AGY_PERMS_QUERY_KEY }, nextState);
      void queryClient.invalidateQueries({ queryKey: AGY_PERMS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: STATE_QUERY_KEY });
    },
  });
}
