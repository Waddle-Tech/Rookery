from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any


def _strip_status_prefix(text: str) -> str:
    s = re.sub(
        r"^\s*(\[(down|up|resolved|recovered|firing|ok|failed|error|warn|warning|critical)\]\s*|(down|up|resolved|recovered|firing|ok|failed|success|succeeded|error|warn|warning|critical)\s*[:\-]\s*)+",
        "",
        (text or "").strip(),
        flags=re.IGNORECASE,
    )
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


@dataclass
class AlertInput:
    channel_slug: str
    title: str
    message: str = ""
    severity: str = "info"  # info | warn | critical
    status: str = "firing"  # firing | resolved
    external_key: str | None = None
    url: str | None = None
    tags: list[str] = field(default_factory=list)


def _norm_severity(val: Any) -> str:
    s = str(val or "").strip().lower()
    if s in {"5", "urgent", "critical", "crit", "error", "err", "down", "fatal", "emergency", "high"}:
        return "critical"
    if s in {"4", "warning", "warn", "degraded", "medium"}:
        return "warn"
    return "info"


def _norm_tags(val: Any) -> list[str]:
    if not val:
        return []
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()][:12]
    if isinstance(val, str):
        return [t.strip() for t in val.split(",") if t.strip()][:12]
    return []


def _parse_json_dict(raw_text: str) -> dict[str, Any] | None:
    try:
        data = json.loads(raw_text)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def parse_generic(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    h = {k.lower(): v for k, v in headers.items()}

    if raw_text.startswith("{"):
        data = _parse_json_dict(raw_text)
        if data is not None:
            title = str(
                data.get("title")
                or data.get("summary")
                or data.get("subject")
                or h.get("x-title")
                or "Notification"
            ).strip()
            message = str(
                data.get("message")
                or data.get("body")
                or data.get("description")
                or data.get("text")
                or ""
            ).strip()
            sev = _norm_severity(
                data.get("severity")
                or data.get("priority")
                or data.get("level")
                or h.get("x-severity")
                or h.get("x-priority")
                or "info"
            )
            status = str(data.get("status") or "firing").strip().lower()
            if status not in {"firing", "resolved"}:
                status = "firing"
            channel = str(data.get("channel") or default_channel).strip().lower()
            url = data.get("url") or data.get("click") or h.get("x-click") or None
            tags = _norm_tags(data.get("tags") or h.get("x-tags"))
            ext_key = str(data.get("external_key") or data.get("key") or "").strip() or None
            return [
                AlertInput(
                    channel_slug=channel,
                    title=title[:200],
                    message=message[:4000],
                    severity=sev,
                    status=status,
                    external_key=ext_key,
                    url=str(url) if url else None,
                    tags=tags,
                )
            ]

    title = (h.get("x-title") or h.get("title") or "Notification").strip()
    sev = _norm_severity(h.get("x-severity") or h.get("x-priority") or h.get("priority") or "info")
    url = h.get("x-click") or h.get("click") or None
    tags = _norm_tags(h.get("x-tags") or h.get("tags"))
    return [
        AlertInput(
            channel_slug=default_channel,
            title=title[:200],
            message=(raw_text or title)[:4000],
            severity=sev,
            status="firing",
            url=str(url) if url else None,
            tags=tags,
        )
    ]


def parse_uptime_kuma(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    data = _parse_json_dict(raw_text)
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "uptime")

    heartbeat = data.get("heartbeat") if isinstance(data.get("heartbeat"), dict) else {}
    monitor = data.get("monitor") if isinstance(data.get("monitor"), dict) else {}
    msg = str(data.get("msg") or heartbeat.get("msg") or "").strip()
    hb_status = heartbeat.get("status")

    # Uptime Kuma sends heartbeat=null & monitor=null for its webhook test button
    if hb_status is None and ("test" in msg.lower() or not monitor):
        return [
            AlertInput(
                channel_slug=default_channel or "uptime",
                title="Uptime Kuma webhook test",
                message=msg or "Webhook connection verified",
                severity="info",
                status="firing",
                tags=["uptime-kuma", "test"],
            )
        ]

    mon_id = monitor.get("id") or heartbeat.get("monitorID") or monitor.get("name") or "unknown"
    mon_name = str(monitor.get("name") or f"Monitor {mon_id}").strip()

    # Uptime Kuma status: 0 = DOWN, 1 = UP, 2 = PENDING, 3 = MAINTENANCE
    if hb_status == 1:
        status = "resolved"
        severity = "info"
        title = f"UP: {mon_name}"
    elif hb_status == 2:
        status = "firing"
        severity = "warn"
        title = f"PENDING: {mon_name}"
    elif hb_status == 3:
        status = "firing"
        severity = "info"
        title = f"MAINTENANCE: {mon_name}"
    else:
        status = "firing"
        severity = "critical"
        title = f"DOWN: {mon_name}"

    mon_url = monitor.get("url")
    if mon_url == "https://":
        mon_url = None
    tags = ["uptime-kuma"]
    if monitor.get("type"):
        tags.append(str(monitor["type"]))

    return [
        AlertInput(
            channel_slug=default_channel or "uptime",
            title=title[:200],
            message=(msg or title)[:4000],
            severity=severity,
            status=status,
            external_key=f"kuma:{mon_id}",
            url=str(mon_url) if mon_url else None,
            tags=tags,
        )
    ]


def parse_alertmanager(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    data = _parse_json_dict(raw_text)
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "infra")

    items = data.get("alerts")
    if not isinstance(items, list) or not items:
        return parse_generic(body_bytes, headers, default_channel or "infra")

    results: list[AlertInput] = []
    for alert in items:
        if not isinstance(alert, dict):
            continue
        labels = alert.get("labels") if isinstance(alert.get("labels"), dict) else {}
        annotations = alert.get("annotations") if isinstance(alert.get("annotations"), dict) else {}
        am_status = str(alert.get("status") or data.get("status") or "firing").lower()
        status = "resolved" if am_status == "resolved" else "firing"
        alertname = str(labels.get("alertname") or "Prometheus Alert")
        instance = str(labels.get("instance") or labels.get("job") or "").strip()
        sev = _norm_severity(labels.get("severity") or ("info" if status == "resolved" else "warn"))
        title = f"RESOLVED: {alertname}" if status == "resolved" else f"{alertname}" + (f" ({instance})" if instance else "")
        desc = str(
            annotations.get("description")
            or annotations.get("summary")
            or annotations.get("message")
            or f"Alert {alertname} is {status}"
        ).strip()
        fp = str(alert.get("fingerprint") or f"{alertname}:{instance}")
        tags = ["alertmanager"]
        if labels.get("severity"):
            tags.append(str(labels["severity"]))
        if labels.get("job"):
            tags.append(str(labels["job"]))
        results.append(
            AlertInput(
                channel_slug=default_channel or "infra",
                title=title[:200],
                message=desc[:4000],
                severity="info" if status == "resolved" else sev,
                status=status,
                external_key=f"am:{fp}",
                url=str(alert.get("generatorURL")) if alert.get("generatorURL") else None,
                tags=tags[:12],
            )
        )
    return results or parse_generic(body_bytes, headers, default_channel or "infra")


def parse_diun(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    data = _parse_json_dict(raw_text)
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "updates")

    entry = data.get("entry") if isinstance(data.get("entry"), dict) else {}
    image = str(data.get("image") or entry.get("image") or "unknown image")
    status_str = str(data.get("status") or "update").lower()
    provider = str(data.get("provider") or "docker")
    hostname = str(data.get("hostname") or "").strip()
    digest = str(data.get("digest") or "")
    hub_link = data.get("hub_link") or None

    title = f"Image {status_str}: {image}"
    parts = [f"Container image {image} ({status_str})"]
    if hostname:
        parts.append(f"Host: {hostname}")
    if digest:
        parts.append(f"Digest: {digest[:19]}")
    if data.get("platform"):
        parts.append(f"Platform: {data['platform']}")

    return [
        AlertInput(
            channel_slug=default_channel or "updates",
            title=title[:200],
            message="\n".join(parts)[:4000],
            severity="info",
            status="firing",
            external_key=f"diun:{hostname}:{image}:{digest[:16]}",
            url=str(hub_link) if hub_link else None,
            tags=["diun", provider],
        )
    ]


def parse_proxmox(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    data = _parse_json_dict(raw_text)
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "backups")

    title = str(data.get("title") or data.get("subject") or "Proxmox Notification").strip()
    message = str(data.get("message") or data.get("body") or raw_text).strip()
    sev = _norm_severity(data.get("severity") or data.get("level") or "info")
    t_low = title.lower()
    status = "firing"
    if any(k in t_low for k in ("fail", "error", "corrupt")):
        sev = "critical"
    elif "warn" in t_low and sev == "info":
        sev = "warn"
    elif sev == "info" and any(k in t_low for k in ("successful", "succeeded", "ok", "finished", "completed", "resolved", "recovered")):
        status = "resolved"
    base_key = _strip_status_prefix(title)[:80]

    return [
        AlertInput(
            channel_slug=default_channel or "backups",
            title=title[:200],
            message=message[:4000],
            severity=sev,
            status=status,
            external_key=f"proxmox:{base_key}" if base_key else None,
            tags=_norm_tags(data.get("tags")) or ["proxmox"],
        )
    ]


def parse_gitea(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    h = {k.lower(): v for k, v in headers.items()}
    event = h.get("x-gitea-event", "event")
    data = _parse_json_dict(raw_text)
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    repo_obj = data.get("repository") if isinstance(data.get("repository"), dict) else {}
    repo = repo_obj.get("full_name") or "repo"
    url = None
    title = f"Gitea {event}: {repo}"
    msg = ""
    status = "firing"
    ext_key: str | None = None

    if isinstance(data.get("issue"), dict):
        issue = data["issue"]
        action = str(data.get("action", "updated"))
        title = f"[{repo}] Issue #{issue.get('number')} {action}: {issue.get('title', '')}"
        msg = str(issue.get("body") or "")[:600]
        url = issue.get("html_url")
        ext_key = f"gitea:{repo}:issue:{issue.get('number')}"
        if action.lower() == "closed":
            status = "resolved"
    elif isinstance(data.get("pull_request"), dict):
        pr = data["pull_request"]
        action = str(data.get("action", "updated"))
        title = f"[{repo}] PR #{pr.get('number')} {action}: {pr.get('title', '')}"
        msg = str(pr.get("body") or "")[:600]
        url = pr.get("html_url")
        ext_key = f"gitea:{repo}:pr:{pr.get('number')}"
        if action.lower() in {"closed", "merged"}:
            status = "resolved"
    elif isinstance(data.get("commits"), list):
        ref = str(data.get("ref", "")).replace("refs/heads/", "")
        count = len(data["commits"])
        title = f"[{repo}] {count} commit(s) pushed to {ref}"
        lines = []
        for c in data["commits"][:5]:
            if isinstance(c, dict):
                first = (str(c.get("message") or "").splitlines() or ["(no commit message)"])[0]
                lines.append(f"- {first}")
        msg = "\n".join(lines)
        url = data.get("compare_url")

    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=title[:200],
            message=(msg or title)[:4000],
            severity="info",
            status=status,
            external_key=ext_key,
            url=str(url) if url else None,
            tags=["gitea", event],
        )
    ]


def _discord_color_severity(color: Any) -> str | None:
    if not isinstance(color, int) or color <= 0:
        return None
    r = (color >> 16) & 0xFF
    g = (color >> 8) & 0xFF
    b = color & 0xFF
    if r >= 180 and g < 100 and b < 110:
        return "critical"
    if r >= 180 and g >= 100 and b < 120:
        return "warn"
    return None


def _is_discord_green(color: Any) -> bool:
    if not isinstance(color, int) or color <= 0:
        return False
    r = (color >> 16) & 0xFF
    g = (color >> 8) & 0xFF
    b = color & 0xFF
    return g >= 140 and r < 110 and b < 130


def _is_recovery_text(text: str) -> bool:
    low = (text or "").lower()
    return any(k in low for k in ("resolved", "recovered", "[up]", "up:", "ok:"))


def parse_discord(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    username = str(data.get("username") or "").strip()
    content = str(data.get("content") or "").strip()
    embeds = data.get("embeds") if isinstance(data.get("embeds"), list) else []
    results: list[AlertInput] = []

    for emb in embeds:
        if not isinstance(emb, dict):
            continue
        title = str(emb.get("title") or username or "Discord notification").strip()
        parts: list[str] = []
        if content:
            parts.append(content)
        if emb.get("description"):
            parts.append(str(emb["description"]).strip())
        fields = emb.get("fields") if isinstance(emb.get("fields"), list) else []
        for f in fields[:12]:
            if isinstance(f, dict) and f.get("name"):
                parts.append(f"{f['name']}: {f.get('value', '')}".strip())
        probe = f"{title} {content}".lower()
        has_err = any(k in probe for k in ("critical", "error", "down", "fatal", "failed"))
        is_resolved = _is_recovery_text(probe) or (_is_discord_green(emb.get("color")) and not has_err)
        if is_resolved:
            sev = "info"
            status = "resolved"
        else:
            sev = _discord_color_severity(emb.get("color"))
            if not sev:
                if has_err:
                    sev = "critical"
                elif any(k in probe for k in ("warn", "degraded")):
                    sev = "warn"
                else:
                    sev = "info"
            status = "firing"
        base_key = _strip_status_prefix(title)[:80]
        url = emb.get("url") or None
        results.append(
            AlertInput(
                channel_slug=default_channel or "general",
                title=title[:200],
                message=("\n".join(parts) or title)[:4000],
                severity=sev,
                status=status,
                external_key=f"discord:{base_key}" if base_key else None,
                url=str(url) if url else None,
                tags=["discord"] + ([username.lower()] if username else []),
            )
        )

    if not results:
        title = username or (content.splitlines()[0] if content else "Discord notification")
        probe = f"{title} {content}".lower()
        has_err = any(k in probe for k in ("critical", "error", "down", "fatal", "failed"))
        is_resolved = _is_recovery_text(probe)
        sev = (
            "info"
            if is_resolved
            else "critical"
            if has_err
            else "warn"
            if any(k in probe for k in ("warn", "degraded"))
            else "info"
        )
        base_key = _strip_status_prefix(title)[:80]
        results.append(
            AlertInput(
                channel_slug=default_channel or "general",
                title=title[:200],
                message=(content or title)[:4000],
                severity=sev,
                status="resolved" if is_resolved else "firing",
                external_key=f"discord:{base_key}" if base_key else None,
                tags=["discord"],
            )
        )
    return results


def parse_gotify(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    title = str(data.get("title") or "Gotify notification").strip()
    message = str(data.get("message") or title).strip()
    try:
        prio = int(data.get("priority", 0))
    except Exception:
        prio = 0
    sev = "critical" if prio >= 8 else "warn" if prio >= 4 else "info"
    url = None
    extras = data.get("extras")
    if isinstance(extras, dict):
        cn = extras.get("client::notification")
        if isinstance(cn, dict):
            click = cn.get("click")
            if isinstance(click, dict) and click.get("url"):
                url = str(click["url"])
    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=title[:200],
            message=message[:4000],
            severity=sev,
            status="firing",
            url=url,
            tags=["gotify"],
        )
    ]


def parse_grafana(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None or not isinstance(data.get("alerts"), list):
        return parse_generic(body_bytes, headers, default_channel or "general")

    out: list[AlertInput] = []
    group_status = str(data.get("status") or "firing").lower()
    for a in data["alerts"]:
        if not isinstance(a, dict):
            continue
        labels = a.get("labels") if isinstance(a.get("labels"), dict) else {}
        ann = a.get("annotations") if isinstance(a.get("annotations"), dict) else {}
        status = "resolved" if str(a.get("status") or group_status).lower() == "resolved" else "firing"
        name = str(labels.get("alertname") or data.get("title") or "Grafana alert").strip()
        summary = str(ann.get("summary") or ann.get("description") or data.get("message") or name).strip()
        sev = _norm_severity(labels.get("severity") or ("info" if status == "resolved" else "warn"))
        fp = str(a.get("fingerprint") or "").strip() or None
        url = a.get("panelURL") or a.get("generatorURL") or data.get("externalURL") or None
        out.append(
            AlertInput(
                channel_slug=str(labels.get("channel") or default_channel or "general").lower(),
                title=f"{'RESOLVED: ' if status == 'resolved' else ''}{name}"[:200],
                message=summary[:4000],
                severity=sev,
                status=status,
                external_key=f"grafana:{fp}" if fp else None,
                url=str(url) if url else None,
                tags=["grafana"],
            )
        )
    return out or parse_generic(body_bytes, headers, default_channel or "general")


def parse_arr(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    event = str(data.get("eventType") or "Notification").strip()
    inst = str(data.get("instanceName") or "Arr").strip()
    msg = str(data.get("message") or "").strip()
    h_type = str(data.get("type") or "").strip()
    url = data.get("applicationUrl") or None

    if event == "HealthIssue":
        sev = _norm_severity(data.get("level") or "warn")
        title = f"{inst}: {h_type or 'Health issue'}"
        ext_key = f"arr:{inst.lower()}:{h_type.lower()}" if h_type else None
        status = "firing"
    elif event == "HealthRestored":
        sev = "info"
        title = f"RESOLVED: {inst}: {h_type or 'Health restored'}"
        ext_key = f"arr:{inst.lower()}:{h_type.lower()}" if h_type else None
        status = "resolved"
    else:
        media = ""
        if isinstance(data.get("series"), dict):
            media = str(data["series"].get("title") or "")
        elif isinstance(data.get("movie"), dict):
            media = str(data["movie"].get("title") or "")
        title = f"{inst} {event}" + (f": {media}" if media else "")
        sev = "info"
        ext_key = None
        status = "firing"

    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=title[:200],
            message=(msg or title)[:4000],
            severity=sev,
            status=status,
            external_key=ext_key,
            url=str(url) if url else None,
            tags=["arr", inst.lower()],
        )
    ]


def parse_truenas(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    raw_lvl = str(data.get("level") or "info").strip().upper()
    sev = (
        "critical"
        if raw_lvl in {"CRITICAL", "ALERT", "EMERGENCY", "ERROR"}
        else "warn"
        if raw_lvl == "WARNING"
        else "info"
    )
    dismissed = bool(data.get("dismissed", False))
    klass = str(data.get("klass") or "").strip()
    title = str(data.get("title") or klass or "TrueNAS alert").strip()
    msg = str(data.get("formatted") or data.get("text") or title).strip()
    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=f"{'RESOLVED: ' if dismissed else ''}{title}"[:200],
            message=msg[:4000],
            severity=sev,
            status="resolved" if dismissed else "firing",
            external_key=f"truenas:{klass.lower()}" if klass else None,
            tags=["truenas"],
        )
    ]


def parse_crowdsec(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    raw_text = body_bytes.decode("utf-8", errors="replace").strip()
    try:
        parsed = json.loads(raw_text)
    except Exception:
        return parse_generic(body_bytes, headers, default_channel or "general")

    decisions: list[dict[str, Any]] = []
    if isinstance(parsed, list):
        for item in parsed:
            if isinstance(item, dict):
                if isinstance(item.get("decisions"), list):
                    decisions.extend(d for d in item["decisions"] if isinstance(d, dict))
                else:
                    decisions.append(item)
    elif isinstance(parsed, dict):
        if isinstance(parsed.get("decisions"), list):
            decisions.extend(d for d in parsed["decisions"] if isinstance(d, dict))
        elif parsed.get("value") or parsed.get("scenario"):
            decisions.append(parsed)

    if not decisions:
        return parse_generic(body_bytes, headers, default_channel or "general")

    lines = []
    for d in decisions[:10]:
        val = d.get("value") or "unknown"
        scen = d.get("scenario") or "alert"
        dur = d.get("duration") or ""
        action = d.get("type") or "ban"
        lines.append(f"- {action} {val} ({scen}{f', {dur}' if dur else ''})")
    if len(decisions) > 10:
        lines.append(f"...and {len(decisions) - 10} more")

    title = (
        f"CrowdSec: {decisions[0].get('type', 'ban')} {decisions[0].get('value', '')}"
        if len(decisions) == 1
        else f"CrowdSec: {len(decisions)} decisions"
    )
    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=title[:200],
            message="\n".join(lines)[:4000],
            severity="critical" if len(decisions) >= 5 else "warn",
            status="firing",
            tags=["crowdsec"],
        )
    ]


def parse_frigate(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    ev = data.get("after") if isinstance(data.get("after"), dict) else data
    label = str(ev.get("sub_label") or ev.get("label") or "object").strip().capitalize()
    camera = str(ev.get("camera") or "camera").strip()
    score = ev.get("top_score") or ev.get("score")
    pct = f" ({int(float(score) * 100)}%)" if isinstance(score, (int, float)) and 0 < float(score) <= 1 else ""
    ev_id = str(ev.get("id") or "").strip() or None
    ev_type = str(data.get("type") or "new").lower()
    title = f"{label} detected on {camera}{pct}"
    return [
        AlertInput(
            channel_slug=default_channel or "general",
            title=title[:200],
            message=f"Event: {ev_type} · Camera: {camera} · Label: {label}{pct}"[:4000],
            severity="info",
            status="resolved" if ev_type == "end" else "firing",
            external_key=f"frigate:{ev_id}" if ev_id else None,
            tags=["frigate", camera.lower(), label.lower()],
        )
    ]


def parse_trivy(
    body_bytes: bytes,
    headers: dict[str, str],
    default_channel: str,
) -> list[AlertInput]:
    data = _parse_json_dict(body_bytes.decode("utf-8", errors="replace"))
    if data is None:
        return parse_generic(body_bytes, headers, default_channel or "general")

    vulns: list[dict[str, Any]] = []
    if isinstance(data.get("Results"), list):
        for res in data["Results"]:
            if isinstance(res, dict) and isinstance(res.get("Vulnerabilities"), list):
                vulns.extend(v for v in res["Vulnerabilities"] if isinstance(v, dict))
    elif isinstance(data.get("vulnerabilities"), list):
        vulns.extend(v for v in data["vulnerabilities"] if isinstance(v, dict))

    crit = [v for v in vulns if str(v.get("Severity") or v.get("severity") or "").upper() == "CRITICAL"]
    high = [v for v in vulns if str(v.get("Severity") or v.get("severity") or "").upper() == "HIGH"]
    target = str(data.get("ArtifactName") or data.get("target") or "scan").strip()

    if crit:
        sev = "critical"
        title = f"Trivy CRITICAL: {len(crit)} CVE(s) in {target}"
    elif high:
        sev = "warn"
        title = f"Trivy HIGH: {len(high)} CVE(s) in {target}"
    else:
        sev = "info"
        title = f"Trivy: {target} (no critical/high CVEs)"

    top = (crit + high)[:5]
    lines = [
        f"- {v.get('VulnerabilityID') or v.get('id') or 'CVE'} ({v.get('PkgName') or v.get('pkg') or 'pkg'})"
        for v in top
    ]
    summary = f"Critical: {len(crit)} · High: {len(high)}"
    if lines:
        summary += "\n" + "\n".join(lines)
    return [
        AlertInput(
            channel_slug=default_channel or "security",
            title=title[:200],
            message=summary[:4000],
            severity=sev,
            status="firing" if (crit or high) else "resolved",
            external_key=f"trivy:{target.lower()[:80]}",
            tags=["trivy", "cve"],
        )
    ]


ADAPTERS = {
    "generic": parse_generic,
    "ntfy": parse_generic,
    "uptime-kuma": parse_uptime_kuma,
    "alertmanager": parse_alertmanager,
    "diun": parse_diun,
    "proxmox": parse_proxmox,
    "gitea": parse_gitea,
    "discord": parse_discord,
    "gotify": parse_gotify,
    "grafana": parse_grafana,
    "arr": parse_arr,
    "truenas": parse_truenas,
    "crowdsec": parse_crowdsec,
    "frigate": parse_frigate,
    "trivy": parse_trivy,
}
