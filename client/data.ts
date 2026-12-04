import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addFromGithubUrlRpc,
  checkUpdatesRpc,
  configWriteRpc,
  downloadRpc,
  inspectGithubUrlRpc,
  type PluginSnapshot,
  removeSkillRpc,
  setSkillAutoUpdateRpc,
  stateReadRpc,
  stateWatchSub,
  updateSkillsRpc,
} from "../shared/contracts";

export const STATE_QUERY_KEY = ["skillsSh", "state"] as const;

export function usePluginStateSync() {
  const queryClient = useQueryClient();
  useSubscription(stateWatchSub, {}, (snapshot) => {
    queryClient.setQueryData(STATE_QUERY_KEY, snapshot);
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
      }
    },
  });
}
