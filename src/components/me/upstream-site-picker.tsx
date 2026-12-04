import { useState } from "react";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useApp } from "@/lib/store";
import {
  readUpstreamDirectory,
  removeLocalUpstreamSite,
  upstreamAddressId,
  upstreamDirectory,
  writeLocalUpstreamSite,
  type LocalUpstreamSite,
  type UpstreamSite,
} from "@/lib/upstream-directory";

const groups = { official: "官方厂商", relay: "第三方中转", custom: "我的站点" } as const;
type Group = keyof typeof groups;

export function UpstreamSitePicker({
  legacy,
  onPick,
  onRemove,
}: {
  legacy: string[];
  onPick: (site: LocalUpstreamSite) => void;
  onRemove: (address: string) => void;
}) {
  const [group, setGroup] = useState<Group>();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const activeAddress = useApp((state) => upstreamAddressId(state.settings.customBaseUrl));
  const { sites: local, removed } = readUpstreamDirectory();
  const relay = upstreamDirectory.relay.filter((site) => !removed.includes(site.address));
  const builtIn = [...upstreamDirectory.official, ...relay];
  const known = new Map(builtIn.map((row) => [row.address, row]));
  const custom = new Map(
    local.filter((row) => !known.has(row.address)).map((row) => [row.address, row]),
  );
  for (const input of legacy) {
    const normalized = upstreamAddressId(input);
    if (
      normalized &&
      !removed.includes(normalized) &&
      !custom.has(normalized) &&
      !known.has(normalized)
    ) {
      custom.set(normalized, { name: new URL(normalized).host, address: normalized, custom: true });
    }
  }
  const pick = (site: UpstreamSite) =>
    onPick({ ...local.find((row) => row.address === site.address), ...site });

  function remove(address: string) {
    try {
      if (!removeLocalUpstreamSite(address)) return;
    } catch {
      setError("无法删除本机站点。");
      return;
    }
    const { settings, patchSettings } = useApp.getState();
    const active = upstreamAddressId(settings.customBaseUrl) === address;
    patchSettings({
      savedUpstreamAddresses: settings.savedUpstreamAddresses?.filter(
        (item) => upstreamAddressId(item) !== address,
      ),
      ...(active && {
        customBaseUrl: "",
        customApiKey: "",
        upstreamModel: "",
        upstreamModels: [],
        toolProbeOk: undefined,
        toolProbeAt: undefined,
        effortProbeOk: undefined,
        effortProbeAt: undefined,
      }),
    });
    onRemove(address);
    setPendingRemoval(undefined);
    setError("");
  }

  const rows = (sites: UpstreamSite[]) =>
    sites.map((site) => (
      <div key={site.address} className="min-w-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="k-row flex min-w-0 flex-1 justify-between gap-2 text-left"
            onClick={() => pick(site)}
          >
            <span className="min-w-0">
              <span className="block">{site.name}</span>
              <span className="block break-all text-xs text-muted">{site.address}</span>
            </span>
            <ChevronRight className="size-4 shrink-0" />
          </button>
          {!upstreamDirectory.official.some((row) => row.address === site.address) && (
            <button
              type="button"
              className="k-btn shrink-0"
              aria-label={`删除 ${site.name}`}
              aria-expanded={pendingRemoval === site.address}
              onClick={() => {
                setError("");
                setPendingRemoval(pendingRemoval === site.address ? undefined : site.address);
              }}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
        {pendingRemoval === site.address && (
          <div className="space-y-2 rounded-xl border border-line p-2">
            <p className="k-note">
              删除此站点及其已记住的密钥。
              {activeAddress === site.address && "此站点正在使用，删除后将清空自定义上游配置。"}
            </p>
            <div className="flex gap-2">
              <button type="button" className="k-btn" onClick={() => setPendingRemoval(undefined)}>
                取消
              </button>
              <button type="button" className="k-btn" onClick={() => remove(site.address)}>
                确认删除
              </button>
            </div>
          </div>
        )}
      </div>
    ));
  if (adding)
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const url = upstreamAddressId(address);
          if (!url || !name.trim()) return;
          if (known.has(url) || custom.has(url)) {
            setError("这个 API 地址已在目录中。");
            return;
          }
          const site = upstreamDirectory.relay.find((row) => row.address === url) ?? {
            name: name.trim(),
            address: url,
            custom: true,
          };
          try {
            writeLocalUpstreamSite(site);
            onPick(site);
          } catch {
            setError("无法写入本机站点。");
          }
        }}
      >
        <label>
          站点名称
          <input
            className="k-input w-full"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          API 地址
          <input
            className="k-input w-full"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="https://example.com/v1"
            autoCapitalize="none"
          />
        </label>
        {error && (
          <p role="status" className="k-note">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className="k-btn"
            onClick={() => {
              setAdding(false);
              setError("");
            }}
          >
            返回
          </button>
          <button
            type="submit"
            className="k-btn k-btn--primary"
            disabled={!name.trim() || !upstreamAddressId(address)}
          >
            保存站点
          </button>
        </div>
      </form>
    );

  const term = query.trim().toLowerCase();
  const sites =
    group === "custom"
      ? [...custom.values()]
      : group
        ? group === "relay"
          ? relay
          : upstreamDirectory.official
        : [...builtIn, ...custom.values()];
  const matches = term
    ? sites.filter(({ name, address }) => `${name} ${address}`.toLowerCase().includes(term))
    : sites;
  return (
    <div className="flex flex-col gap-1">
      {group && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="k-btn"
            onClick={() => {
              setGroup(undefined);
              setQuery("");
            }}
          >
            ‹ {groups[group]}
          </button>
          {group === "custom" && (
            <button
              type="button"
              className="k-add-action"
              aria-label="添加站点"
              onClick={() => setAdding(true)}
            >
              <Plus className="size-4" />
            </button>
          )}
        </div>
      )}
      <input
        type="search"
        aria-label="搜索站点"
        placeholder="搜索名称或域名"
        className="k-input w-full"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && (
        <p role="status" className="k-note">
          {error}
        </p>
      )}
      {group === "relay" && <p className="k-note">请求和密钥会发送到所选中转站。</p>}
      {group || term ? (
        matches.length ? (
          rows(matches)
        ) : (
          <p className="k-note">没有匹配的站点</p>
        )
      ) : (
        <>
          {local.some((row) => row.usedAt) && <p className="k-note mt-2">最近使用</p>}
          {rows(local.filter((row) => row.usedAt).slice(0, 3))}
          {(Object.keys(groups) as Group[]).map((id) => (
            <button
              key={id}
              type="button"
              className="k-row flex w-full justify-between"
              onClick={() => setGroup(id)}
            >
              {groups[id]}
              <ChevronRight className="size-4" />
            </button>
          ))}
        </>
      )}
    </div>
  );
}
