from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any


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
    if any(k in title.lower() for k in ("fail", "error", "corrupt")):
        sev = "critical"
    elif "warn" in title.lower() and sev == "info":
        sev = "warn"

    return [
        AlertInput(
            channel_slug=default_channel or "backups",
            title=title[:200],
            message=message[:4000],
            severity=sev,
            status="firing",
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

    if isinstance(data.get("issue"), dict):
        issue = data["issue"]
        action = data.get("action", "updated")
        title = f"[{repo}] Issue #{issue.get('number')} {action}: {issue.get('title', '')}"
        msg = str(issue.get("body") or "")[:600]
        url = issue.get("html_url")
    elif isinstance(data.get("pull_request"), dict):
        pr = data["pull_request"]
        action = data.get("action", "updated")
        title = f"[{repo}] PR #{pr.get('number')} {action}: {pr.get('title', '')}"
        msg = str(pr.get("body") or "")[:600]
        url = pr.get("html_url")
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
            status="firing",
            url=str(url) if url else None,
            tags=["gitea", event],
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
}
