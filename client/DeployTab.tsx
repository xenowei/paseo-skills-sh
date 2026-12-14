// Portions adapted from paseo-skill-hub (https://github.com/LucasLan666666/paseo-skill-hub).
// Copyright (c) 2026 Lan Yuzhou — MIT License (see THIRD_PARTY_NOTICES.md).

import { useRpc } from "@getpaseo/plugin/client";
import {
  FlatList,
  Icon,
  Loading,
  Markdown,
  ScrollView,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type BrokenLink,
  type DeployCell,
  type DeployLinkOp,
  deployReadSkillRpc,
  type DeployTargetStatus,
  type DiscoveredSkill,
  MAX_DEPLOY_BATCH,
} from "../shared/contracts";
import {
  DEPLOY_SCAN_QUERY_KEY,
  pullSummary,
  STATE_QUERY_KEY,
  useAgyPermissions,
  useDeployApplyMutation,
  useDeployPruneMutation,
  useDeployPull,
  useDeployScan,
  useGrantAllAgyPermissionsMutation,
  usePluginState,
} from "./data";
import { localizeDeployError, type MessageKey, type Translate } from "./i18n";
import {
  Banner,
  baseName,
  Button,
  Checkbox,
  Chip,
  EmptyState,
  IconButton,
  MONO,
  Sheet,
  TextField,
  tildify,
  useKit,
  Wash,
} from "./kit";
import { isAntigravityTarget, targetLabel, targetReaders } from "./targets";

const ROW_HEIGHT = 44;
const CHECK_WIDTH = 32;

const opKey = (skill: string, targetId: string) => `${targetId}\n${skill}`;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += MAX_DEPLOY_BATCH) out.push(items.slice(i, i + MAX_DEPLOY_BATCH));
  return out;
}

function matchesSkill(skill: DiscoveredSkill, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return [skill.name, skill.dirName, skill.description, skill.path].some((value) =>
    value.toLowerCase().includes(q),
  );
}

function cellMessage(
  t: Translate,
  skill: DiscoveredSkill,
  targetName: string,
  cell: DeployCell,
): string {
  const vars = { target: targetName, skill: skill.name, link: cell.target ?? "" };
  if (cell.state === "broken") return t("cell.brokenToast", vars);
  if (cell.state === "source") return t("cell.sourceToast", vars);
  const key: Record<NonNullable<DeployCell["reason"]>, MessageKey> = {
    directory: "cell.conflictDirectory",
    file: "cell.conflictFile",
    link: "cell.conflictLink",
    error: "cell.conflictError",
  };
  return t(key[cell.reason ?? "error"], vars);
}

export function DeployTab({ onOpenSettings }: { onOpenSettings(): void }) {
  const { colors, compact, t, home } = useKit();
  const toast = useToast();
  const queryClient = useQueryClient();
  const state = usePluginState();
  const revision = state.data?.configRevision;
  const scan = useDeployScan(revision);
  const agyPerms = useAgyPermissions(revision);
  const applyOps = useDeployApplyMutation();
  const pruneLinks = useDeployPruneMutation();
  const grantAllAgy = useGrantAllAgyPermissionsMutation();

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [preview, setPreview] = useState<{ skill: DiscoveredSkill; open: boolean } | null>(null);
  const [brokenOpen, setBrokenOpen] = useState(false);

  const data = scan.data;
  const targets = useMemo(() => data?.targets.filter((item) => item.dir) ?? [], [data]);
  const visible = useMemo(
    () => (data?.skills ?? []).filter((skill) => matchesSkill(skill, query.trim())),
    [data, query],
  );
  const chosen = useMemo(
    () => (data?.skills ?? []).filter((skill) => selected.has(skill.path)),
    [data, selected],
  );
  const batchTargets = targets.filter((target) => !excluded.has(target.id));
  const missingSources = data?.sources.filter((source) => !source.exists) ?? [];
  const git = useDeployPull(data?.sources ?? []);

  const hasAgyTarget = useMemo(
    () => targets.some((target) => isAntigravityTarget(target.path, home)),
    [targets, home],
  );
  const agyBlocked = Boolean(agyPerms.data?.directories.some((dir) => dir.blockedBy !== null));
  const agyMissingRead = Boolean(
    agyPerms.data?.directories.some((dir) => dir.exists && dir.effectiveMode === "none"),
  );

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: STATE_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: DEPLOY_SCAN_QUERY_KEY }),
    ]);

  async function run(ops: DeployLinkOp[], skipped = 0) {
    if (ops.length === 0) return;
    const keys = ops.map((op) => opKey(op.skill, op.targetId));
    setPending((prev) => new Set([...prev, ...keys]));
    try {
      const results = [];
      for (const chunk of chunks(ops)) {
        results.push(...(await applyOps.mutateAsync({ ops: chunk })).results);
      }
      const failed = results.filter((result) => !result.ok);
      if (failed.length === 1) toast.error(localizeDeployError(t, failed[0].error));
      else if (failed.length > 1)
        toast.error(
          t("deploy.failed", {
            count: failed.length,
            error: localizeDeployError(t, failed[0].error),
          }),
        );
      else if (skipped > 0)
        toast.show(t("deploy.doneSkipped", { count: ops.length, skipped }), {
          variant: "warning",
        });
      else if (ops.length > 1)
        toast.show(t("deploy.done", { count: ops.length }), { variant: "success" });
    } catch (error) {
      toast.error(localizeDeployError(t, error));
    } finally {
      await refresh();
      setPending((prev) => {
        const next = new Set(prev);
        for (const key of keys) next.delete(key);
        return next;
      });
    }
  }

  function pressCell(skill: DiscoveredSkill, target: DeployTargetStatus) {
    const cell = skill.cells[target.id] ?? { state: "none" };
    const op = { skill: skill.path, targetId: target.id };
    if (cell.state === "linked") return void run([{ ...op, action: "undeploy" }]);
    if (cell.state === "none") return void run([{ ...op, action: "deploy" }]);
    toast.show(cellMessage(t, skill, targetLabel(t, target), cell), {
      variant: cell.state === "source" ? "info" : "warning",
      durationMs: 4000,
    });
  }

  function batch(action: DeployLinkOp["action"]) {
    const ops: DeployLinkOp[] = [];
    let skipped = 0;
    for (const skill of chosen) {
      for (const target of batchTargets) {
        const stateVal = skill.cells[target.id]?.state;
        if (action === "deploy" && stateVal === "none") {
          ops.push({ action, skill: skill.path, targetId: target.id });
        } else if (action === "undeploy" && stateVal === "linked") {
          ops.push({ action, skill: skill.path, targetId: target.id });
        } else if (action === "deploy" && (stateVal === "conflict" || stateVal === "broken")) {
          skipped++;
        }
      }
    }
    if (ops.length === 0) {
      toast.show(
        skipped > 0 ? t("deploy.nothingToDeploy", { skipped }) : t("deploy.nothingToChange"),
        { variant: skipped > 0 ? "warning" : "default" },
      );
      return;
    }
    void run(ops, skipped);
  }

  async function prune(links: readonly BrokenLink[]) {
    try {
      let removed = 0;
      const errors: { path: string; error: string }[] = [];
      for (const chunk of chunks(links.map((link) => link.path))) {
        const result = await pruneLinks.mutateAsync({ paths: chunk });
        removed += result.removed;
        errors.push(...result.errors);
      }
      if (errors.length > 0) {
        const first = `${baseName(errors[0].path)}: ${localizeDeployError(t, errors[0].error)}`;
        toast.error(t("broken.partial", { count: removed, failed: errors.length, error: first }));
      } else {
        toast.show(t("broken.done", { count: removed }), { variant: "success" });
      }
      setBrokenOpen(false);
    } catch (error) {
      toast.error(localizeDeployError(t, error));
    } finally {
      await refresh();
    }
  }

  async function pullAll() {
    const summary = pullSummary(t, await git.pullAll());
    if (summary.error) toast.error(summary.text);
    else toast.show(summary.text, { variant: "success" });
  }

  async function handleGrantAllRead() {
    try {
      await grantAllAgy.mutateAsync({ mode: "read" });
      toast.show(t("agy.grantAllDone"), { variant: "success" });
    } catch (error) {
      toast.error(
        t("agy.updateFailed", { error: error instanceof Error ? error.message : String(error) }),
      );
    }
  }

  function toggleAll() {
    const all = visible.length > 0 && visible.every((skill) => selected.has(skill.path));
    setSelected((prev) => {
      const next = new Set(prev);
      for (const skill of visible) {
        if (all) next.delete(skill.path);
        else next.add(skill.path);
      }
      return next;
    });
  }

  function toggleOne(path: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  if (state.isError) {
    return (
      <Banner
        tone="danger"
        icon="CircleAlert"
        text={t("deploy.settingsError", {
          error: state.error instanceof Error ? state.error.message : String(state.error),
        })}
        action={<Button icon="Settings" label={t("common.openSettings")} onPress={onOpenSettings} />}
      />
    );
  }
  if (state.isLoading || (scan.isPending && !scan.isError)) {
    return (
      <View style={{ flex: 1, minHeight: 160 }}>
        <Loading />
      </View>
    );
  }
  if (scan.isError && !data) {
    return (
      <Banner
        tone="danger"
        icon="CircleAlert"
        text={t("deploy.scanError", { error: localizeDeployError(t, scan.error) })}
        action={<Button label={t("common.retry")} onPress={() => void scan.refetch()} />}
      />
    );
  }
  if (!data) {
    return (
      <View style={{ flex: 1, minHeight: 160 }}>
        <Loading />
      </View>
    );
  }

  if (data.sources.length === 0) {
    return (
      <EmptyState
        icon="FolderPlus"
        title={t("deploy.emptySources.title")}
        hint={t("deploy.emptySources.text")}
        action={
          <Button
            tone="primary"
            icon="Settings"
            label={t("common.openSettings")}
            onPress={onOpenSettings}
          />
        }
      />
    );
  }

  const allVisibleSelected = visible.length > 0 && visible.every((s) => selected.has(s.path));
  const someVisibleSelected = visible.some((s) => selected.has(s.path));
  const targetName = (id: string) => {
    const target = data.targets.find((item) => item.id === id);
    return target ? targetLabel(t, target) : id;
  };

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <TextField
          surface="toolbar"
          size="md"
          icon="Search"
          value={query}
          onChangeText={setQuery}
          placeholder={t("deploy.search")}
          accessibilityLabel={t("deploy.searchLabel")}
          clearLabel={t("deploy.clearSearch")}
          onClear={() => setQuery("")}
          style={{ flex: 1, minWidth: 180 }}
        />
        {git.gitSources.length > 0 ? (
          <Button
            size="md"
            icon="Download"
            label={git.anyPulling ? t("pull.pending") : t("pull.all")}
            disabled={git.allPulling}
            onPress={() => void pullAll()}
          />
        ) : null}
        <Button
          size="md"
          icon="RefreshCw"
          label={scan.isFetching ? t("deploy.refreshing") : t("deploy.refresh")}
          disabled={scan.isFetching}
          onPress={() => void refresh()}
        />
      </View>

      {!compact ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          {t("deploy.stats", { skills: data.skills.length, targets: targets.length })}
        </Text>
      ) : null}

      {hasAgyTarget && agyPerms.data && !agyPerms.data.error && agyBlocked ? (
        <Banner
          tone="warning"
          icon="ShieldAlert"
          text={t("agy.bannerBlocked")}
          action={
            <Button
              icon="Settings"
              label={t("agy.bannerOpenSettings")}
              onPress={onOpenSettings}
            />
          }
        />
      ) : hasAgyTarget && agyPerms.data && !agyPerms.data.error && agyMissingRead ? (
        <Banner
          tone="warning"
          icon="ShieldAlert"
          text={t("agy.bannerMissing")}
          action={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Button
                tone="primary"
                icon="ShieldCheck"
                label={t("agy.grantAllRead")}
                disabled={grantAllAgy.isPending}
                onPress={() => void handleGrantAllRead()}
              />
              <Button label={t("agy.bannerOpenSettings")} onPress={onOpenSettings} />
            </View>
          }
        />
      ) : null}

      {chosen.length > 0 ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            padding: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {t("deploy.selected", { count: chosen.length })}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("deploy.targets")}</Text>
          {targets.map((target) => (
            <Chip
              key={target.id}
              label={targetLabel(t, target)}
              active={!excluded.has(target.id)}
              onPress={() =>
                setExcluded((prev) => {
                  const next = new Set(prev);
                  if (next.has(target.id)) next.delete(target.id);
                  else next.add(target.id);
                  return next;
                })
              }
            />
          ))}
          <View style={{ flexDirection: "row", gap: 8, marginLeft: "auto" }}>
            <Button
              tone="primary"
              icon="Link"
              label={t("deploy.deploy")}
              disabled={batchTargets.length === 0}
              onPress={() => batch("deploy")}
            />
            <Button
              icon="Unlink"
              label={t("deploy.undeploy")}
              disabled={batchTargets.length === 0}
              onPress={() => batch("undeploy")}
            />
            <IconButton
              icon="X"
              label={t("deploy.clearSelection")}
              onPress={() => setSelected(new Set())}
            />
          </View>
        </View>
      ) : null}

      {data.broken.length > 0 ? (
        <Banner
          tone="warning"
          icon="Unlink"
          text={t("deploy.brokenBanner", { count: data.broken.length })}
          action={<Button label={t("deploy.view")} onPress={() => setBrokenOpen(true)} />}
        />
      ) : null}
      {missingSources.length > 0 ? (
        <Banner
          tone="danger"
          icon="FolderX"
          text={t("deploy.missingSources", {
            paths: missingSources.map((source) => source.path).join(", "),
          })}
        />
      ) : null}
      {data.truncated ? <Banner tone="warning" icon="TriangleAlert" text={t("deploy.truncated")} /> : null}

      {data.skills.length === 0 ? (
        <EmptyState
          icon="SearchX"
          title={t("deploy.emptySkills.title")}
          hint={t("deploy.emptySkills.text")}
          action={
            <Button icon="Settings" label={t("deploy.checkSources")} onPress={onOpenSettings} />
          }
        />
      ) : targets.length === 0 ? (
        <EmptyState
          icon="Bot"
          title={t("deploy.noTargets.title")}
          hint={t("deploy.noTargets.text")}
          action={
            <Button icon="Settings" label={t("common.openSettings")} onPress={onOpenSettings} />
          }
        />
      ) : (
        <Matrix
          skills={visible}
          allSkills={data.skills}
          targets={targets}
          selected={selected}
          pending={pending}
          allSelected={allVisibleSelected}
          someSelected={someVisibleSelected}
          onToggleAll={toggleAll}
          onToggle={toggleOne}
          onCell={pressCell}
          onOpen={(skill) => setPreview({ skill, open: true })}
          onTarget={(target) => {
            const readers = targetReaders(target.path);
            const vars = { name: targetLabel(t, target), dir: target.path, readers: readers ?? "" };
            const text = t(readers ? "deploy.targetDir" : "deploy.targetDirCustom", vars);
            toast.show(target.exists ? text : text + t("deploy.targetMissing"), {
              durationMs: 4000,
            });
          }}
        />
      )}

      {preview ? (
        <Preview
          skill={preview.skill}
          parentName={data.skills.find((s) => s.path === preview.skill.parent)?.name ?? null}
          childCount={data.skills.filter((s) => s.parent === preview.skill.path).length}
          open={preview.open}
          targets={targets}
          home={data.home}
          onClose={() => setPreview({ ...preview, open: false })}
        />
      ) : null}

      <Sheet title={t("broken.title")} open={brokenOpen} onClose={() => setBrokenOpen(false)}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{t("broken.text")}</Text>
        {data.broken.map((link) => (
          <View key={link.path} style={{ gap: 2 }}>
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {targetName(link.targetId)} · {baseName(link.path)}
            </Text>
            <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO }}>
              {tildify(link.path, data.home)} → {tildify(link.target, data.home)}
            </Text>
          </View>
        ))}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button label={t("common.cancel")} onPress={() => setBrokenOpen(false)} />
          <Button
            tone="primary"
            icon="Trash2"
            label={pruneLinks.isPending ? t("broken.cleaning") : t("broken.clean")}
            disabled={pruneLinks.isPending}
            onPress={() => void prune(data.broken)}
          />
        </View>
      </Sheet>
    </View>
  );
}

interface MatrixProps {
  skills: readonly DiscoveredSkill[];
  allSkills: readonly DiscoveredSkill[];
  targets: readonly DeployTargetStatus[];
  selected: ReadonlySet<string>;
  pending: ReadonlySet<string>;
  allSelected: boolean;
  someSelected: boolean;
  onToggleAll(): void;
  onToggle(path: string): void;
  onCell(skill: DiscoveredSkill, target: DeployTargetStatus): void;
  onOpen(skill: DiscoveredSkill): void;
  onTarget(target: DeployTargetStatus): void;
}

/**
 * Target columns take what is left after a minimum name column, within limits; the name column
 * gets the rest. Only when even the minimums do not fit does the table scroll sideways.
 */
function fitColumns(width: number, count: number, compact: boolean) {
  const nameMin = compact ? 96 : 200;
  const nameFloor = 80;
  const column = Math.max(
    42,
    Math.min(compact ? 64 : 84, Math.floor((width - CHECK_WIDTH - nameMin) / Math.max(count, 1))),
  );
  const name = Math.max(nameFloor, width - CHECK_WIDTH - column * count);
  return { column, name, total: CHECK_WIDTH + name + column * count };
}

function Matrix(props: MatrixProps) {
  const { colors, compact, t } = useKit();
  const { skills, targets } = props;
  const [width, setWidth] = useState(0);
  const { column, name: nameWidth, total } = fitColumns(width, targets.length, compact);
  const scrolls = width > 0 && total > width;

  const linkedCount = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const skill of props.allSkills) {
      for (const target of targets) {
        if (skill.cells[target.id]?.state === "linked") {
          counts[target.id] = (counts[target.id] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [props.allSkills, targets]);

  const table = (
    <View style={scrolls ? { width: total } : { flex: 1, width: total }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 44,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <View style={{ width: CHECK_WIDTH, alignItems: "center" }}>
          <Checkbox
            checked={props.allSelected}
            mixed={!props.allSelected && props.someSelected}
            label={t("deploy.selectAll")}
            onPress={props.onToggleAll}
          />
        </View>
        <Text
          numberOfLines={1}
          style={{ width: nameWidth, color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}
        >
          {t("deploy.column", { count: skills.length })}
        </Text>
        {targets.map((target) => (
          <Pressable
            key={target.id}
            accessibilityRole="button"
            accessibilityLabel={t("deploy.targetColumn", { name: targetLabel(t, target) })}
            onPress={() => props.onTarget(target)}
            style={{ width: column, alignItems: "center", paddingHorizontal: 2, paddingVertical: 4 }}
          >
            <Text
              numberOfLines={compact ? 1 : 2}
              adjustsFontSizeToFit={compact}
              minimumFontScale={0.7}
              style={{
                color: colors.foreground,
                fontSize: compact ? 10 : 11,
                fontWeight: "600",
                textAlign: "center",
              }}
            >
              {targetLabel(t, target)}
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 10 }}>
              {linkedCount[target.id] ?? 0}
            </Text>
          </Pressable>
        ))}
      </View>
      <FlatList
        style={{ flex: 1, minHeight: 0 }}
        data={skills}
        keyExtractor={(skill) => skill.path}
        extraData={[props.selected, props.pending, targets, column, nameWidth]}
        initialNumToRender={30}
        windowSize={11}
        getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
        ListEmptyComponent={
          <Text style={{ color: colors.foregroundMuted, fontSize: 13, padding: 16 }}>
            {t("deploy.noMatch")}
          </Text>
        }
        renderItem={({ item }) => (
          <Row
            skill={item}
            targets={targets}
            column={column}
            nameWidth={nameWidth}
            selected={props.selected.has(item.path)}
            pending={props.pending}
            onToggle={props.onToggle}
            onCell={props.onCell}
            onOpen={props.onOpen}
          />
        )}
      />
    </View>
  );

  return (
    <View
      onLayout={(event) => setWidth(Math.floor(event.nativeEvent.layout.width) - 2)}
      style={{
        flex: 1,
        minHeight: 0,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 10,
        overflow: "hidden",
        backgroundColor: colors.surface0,
      }}
    >
      {width <= 0 ? null : scrolls ? (
        <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          {table}
        </ScrollView>
      ) : (
        table
      )}
    </View>
  );
}

function Row({
  skill,
  targets,
  column,
  nameWidth,
  selected,
  pending,
  onToggle,
  onCell,
  onOpen,
}: {
  skill: DiscoveredSkill;
  targets: readonly DeployTargetStatus[];
  column: number;
  nameWidth: number;
  selected: boolean;
  pending: ReadonlySet<string>;
  onToggle(path: string): void;
  onCell(skill: DiscoveredSkill, target: DeployTargetStatus): void;
  onOpen(skill: DiscoveredSkill): void;
}) {
  const { colors, compact, t } = useKit();
  const indent = skill.depth * (compact ? 10 : 16);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        height: ROW_HEIGHT,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      {selected ? <Wash color={colors.accent} opacity={0.07} /> : null}
      <View style={{ width: CHECK_WIDTH, alignItems: "center" }}>
        <Checkbox
          checked={selected}
          label={t("deploy.select", { name: skill.name })}
          onPress={() => onToggle(skill.path)}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("deploy.preview", { name: skill.name })}
        onPress={() => onOpen(skill)}
        style={{
          width: nameWidth,
          height: ROW_HEIGHT,
          paddingLeft: indent,
          paddingRight: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        {skill.depth > 0 ? <Icon name="CornerDownRight" size={12} color={colors.foregroundMuted} /> : null}
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, color: colors.foreground, fontSize: 13, fontWeight: "500" }}
        >
          {skill.name}
        </Text>
        {skill.duplicate ? <Tag label={t("deploy.duplicate")} color={colors.statusWarning} /> : null}
      </Pressable>
      {targets.map((target) => (
        <View key={target.id} style={{ width: column, alignItems: "center" }}>
          <CellButton
            cell={skill.cells[target.id]}
            pending={pending.has(opKey(skill.path, target.id))}
            label={`${skill.name} → ${targetLabel(t, target)}`}
            onPress={() => onCell(skill, target)}
          />
        </View>
      ))}
    </View>
  );
}

function Tag({ label, color }: { label: string; color: string }) {
  return (
    <View
      style={{
        paddingHorizontal: 5,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: color,
        overflow: "hidden",
      }}
    >
      <Wash color={color} opacity={0.1} />
      <Text style={{ color, fontSize: 10, lineHeight: 15 }}>{label}</Text>
    </View>
  );
}

const STATE_KEY: Record<DeployCell["state"], MessageKey> = {
  linked: "cell.linked",
  none: "cell.none",
  conflict: "cell.conflict",
  broken: "cell.broken",
  source: "cell.source",
};

function CellButton({
  cell,
  pending,
  label,
  onPress,
}: {
  cell: DeployCell | undefined;
  pending: boolean;
  label: string;
  onPress(): void;
}) {
  const { colors, t } = useKit();
  const state = cell?.state ?? "none";
  const look = {
    linked: { color: colors.accent, icon: "Check", wash: 1, iconColor: colors.accentForeground },
    none: { color: colors.border, icon: null, wash: 0, iconColor: colors.foregroundMuted },
    conflict: {
      color: colors.statusWarning,
      icon: "TriangleAlert",
      wash: 0.12,
      iconColor: colors.statusWarning,
    },
    broken: {
      color: colors.statusDanger,
      icon: "Unlink",
      wash: 0.12,
      iconColor: colors.statusDanger,
    },
    source: {
      color: colors.foregroundMuted,
      icon: "Folder",
      wash: 0.12,
      iconColor: colors.foregroundMuted,
    },
  }[state];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${t(STATE_KEY[state])}`}
      accessibilityState={{ busy: pending, disabled: pending }}
      disabled={pending}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 26,
        height: 26,
        borderRadius: 7,
        borderWidth: 1.5,
        borderColor: look.color,
        backgroundColor: look.wash === 1 ? look.color : "transparent",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        opacity: pending ? 0.35 : pressed ? 0.7 : 1,
      })}
    >
      {look.wash > 0 && look.wash < 1 ? <Wash color={look.color} opacity={look.wash} /> : null}
      {look.icon ? <Icon name={look.icon} size={14} color={look.iconColor} /> : null}
    </Pressable>
  );
}

function Preview({
  skill,
  parentName,
  childCount,
  open,
  targets,
  home,
  onClose,
}: {
  skill: DiscoveredSkill;
  parentName: string | null;
  childCount: number;
  open: boolean;
  targets: readonly DeployTargetStatus[];
  home: string;
  onClose(): void;
}) {
  const { colors, t } = useKit();
  const readSkill = useRpc(deployReadSkillRpc);
  const doc = useQuery({
    queryKey: ["skillsSh", "deploy", "read", skill.path],
    queryFn: () => readSkill({ path: skill.path }),
    enabled: open,
  });
  const deployed = targets.filter((target) => skill.cells[target.id]?.state === "linked");
  return (
    <Sheet title={skill.name} open={open} onClose={onClose}>
      {skill.description ? (
        <Text style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>
          {skill.description}
        </Text>
      ) : null}
      <View style={{ gap: 4 }}>
        <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO }}>
          {tildify(skill.path, home)}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          {deployed.length > 0
            ? t("deploy.deployedTo", {
                targets: deployed.map((item) => targetLabel(t, item)).join(", "),
              })
            : t("deploy.notDeployed")}
        </Text>
        {parentName !== null || childCount > 0 ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {[
              parentName !== null ? t("deploy.parent", { name: parentName }) : null,
              childCount > 0 ? t("deploy.children", { count: childCount }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
      </View>
      <View style={{ height: 1, backgroundColor: colors.border }} />
      {doc.isPending ? (
        <View style={{ minHeight: 80 }}>
          <Loading />
        </View>
      ) : doc.isError ? (
        <Text style={{ color: colors.statusDanger, fontSize: 13 }}>
          {localizeDeployError(t, doc.error)}
        </Text>
      ) : (
        <>
          <Markdown>{doc.data.body}</Markdown>
          {doc.data.truncated ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {t("deploy.bodyTruncated")}
            </Text>
          ) : null}
        </>
      )}
    </Sheet>
  );
}
