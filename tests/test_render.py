"""Render tests of the template over a matrix of answers.

Each case renders the template with Copier and checks properties that every generated project
must have, plus the files each answer adds or removes.
"""

from __future__ import annotations

import json
import py_compile
import re
import subprocess
import sys
import tomllib
from pathlib import Path
from typing import Any

import pytest
import yaml
from check_style import FORBIDDEN
from conftest import Render

from copier import run_copy

pytestmark = pytest.mark.render

CASES: dict[str, dict[str, Any]] = {
    "defaults": {},
    "api-only-celery-langgraph": {
        "web_frontend": "none",
        "task_backend": "celery",
        "ai_framework": "langgraph",
        "llm_provider": "anthropic",
        "vector_database": "pgvector",
        "ci_provider": "gitlab",
        "kubernetes": False,
    },
    "arq-on-premise-llm": {
        "task_backend": "arq",
        "llm_provider": "openai_compatible",
        "vector_database": "none",
        "logfire": True,
        "languages": ["en"],
    },
}

TEXT_SUFFIXES = {".py", ".md", ".toml", ".yml", ".yaml", ".json", ".ts", ".tsx", ".html", ".txt"}


def answers(case: str) -> dict[str, Any]:
    return {"project_name": "acme_service", **CASES[case]}


def text_files(project: Path) -> list[Path]:
    skipped = {"node_modules", ".venv", ".ruff_cache"}
    return [
        p
        for p in project.rglob("*")
        if p.is_file() and p.suffix in TEXT_SUFFIXES and not skipped & set(p.parts)
    ]


@pytest.mark.parametrize("case", list(CASES))
def test_every_project_is_complete_and_clean(render: Render, case: str) -> None:
    project = render(answers(case))
    assert not (project / "_post_gen.py").exists(), "the post-generation task must clean up"
    assert not list(project.rglob("*.jinja")), "no template suffix may reach the project"
    for name in ("NOTICE", "THIRD_PARTY_NOTICES.md", "skills.lock.toml", "AGENTS.md"):
        assert (project / name).is_file(), name
    recorded = yaml.safe_load((project / ".copier-answers.yml").read_text(encoding="utf-8"))
    assert recorded["_src_path"], "the answers file records the template source"
    assert "Keelstone" in (project / "NOTICE").read_text(encoding="utf-8")


@pytest.mark.parametrize("case", list(CASES))
def test_python_compiles(render: Render, case: str) -> None:
    project = render(answers(case))
    for path in (project / "backend").rglob("*.py"):
        if ".venv" not in path.parts:
            py_compile.compile(str(path), doraise=True)


@pytest.mark.parametrize("case", list(CASES))
def test_house_style(render: Render, case: str) -> None:
    project = render(answers(case))
    offending = [
        f"{p.relative_to(project)}: {m.group()!r}"
        for p in text_files(project)
        for m in [FORBIDDEN.search(p.read_text(encoding="utf-8", errors="replace"))]
        if m
    ]
    assert not offending


@pytest.mark.parametrize("case", list(CASES))
def test_frontend_follows_the_answer(render: Render, case: str) -> None:
    project = render(answers(case))
    wanted = CASES[case].get("web_frontend", "react") == "react"
    assert (project / "frontend" / "package.json").is_file() is wanted
    assert (project / "scripts" / "generate-client.sh").is_file() is wanted


@pytest.mark.parametrize("case", list(CASES))
def test_translations_follow_the_languages(render: Render, case: str) -> None:
    """Catalogs, emails and the frontend language list exist only for the chosen languages."""
    project = render(answers(case))
    italian = "it" in CASES[case].get("languages", ["en", "it"])
    backend = project / "backend"
    assert (backend / "app" / "locales" / "it").is_dir() is italian
    assert (backend / "emails" / "compiled" / "it").is_dir() is italian
    assert (backend / "emails" / "compiled" / "welcome.html").is_file()
    if CASES[case].get("web_frontend", "react") == "react":
        frontend = project / "frontend" / "src" / "locales"
        assert (frontend / "it.json").is_file() is italian
        assert ('code: "it"' in (frontend / "languages.ts").read_text(encoding="utf-8")) is italian


def _nav_pages(nav: list[Any]) -> list[str]:
    pages: list[str] = []
    for entry in nav:
        if isinstance(entry, str):
            pages.append(entry)
        else:
            for value in entry.values():
                pages += _nav_pages(value) if isinstance(value, list) else [value]
    return pages


@pytest.mark.parametrize("case", list(CASES))
def test_documentation_site_is_complete(render: Render, case: str) -> None:
    """Every page of the navigation exists, translations are current, CI builds the site."""
    project = render(answers(case))
    config = tomllib.loads((project / "zensical.toml").read_text(encoding="utf-8"))["project"]
    missing = [p for p in _nav_pages(config["nav"]) if not (project / "docs" / "en" / p).is_file()]
    assert not missing, missing
    italian = "it" in CASES[case].get("languages", ["en", "it"])
    assert (project / "docs" / "it").is_dir() is italian
    assert (project / "i18n" / "it.yaml").is_file() is italian
    check = subprocess.run(
        [sys.executable, "scripts/i18n.py", "check"],
        cwd=project,
        capture_output=True,
        text=True,
        check=False,
    )
    assert check.returncode == 0, check.stdout + check.stderr
    pipelines = [project / ".gitlab-ci.yml", *(project / ".github" / "workflows").glob("*.yml")]
    assert any("make docs" in p.read_text(encoding="utf-8") for p in pipelines if p.is_file())


@pytest.mark.parametrize("case", list(CASES))
def test_ci_runs_only_existing_frontend_scripts(render: Render, case: str) -> None:
    """Upstream CI called scripts of the vstorm Next.js frontend that the official one lacks."""
    project = render(answers(case))
    package = project / "frontend" / "package.json"
    if not package.is_file():
        return
    scripts = set(json.loads(package.read_text(encoding="utf-8"))["scripts"])
    assert (project / "frontend" / "bun.lock").is_file(), "frozen installs need the lockfile"
    pipelines = [project / ".gitlab-ci.yml", *(project / ".github" / "workflows").glob("*.yml")]
    called = {
        match
        for path in pipelines
        if path.is_file()
        for match in re.findall(r"bun run ([\w:-]+)", path.read_text(encoding="utf-8"))
    }
    assert called, "the pipeline checks the frontend"
    assert called <= scripts, called - scripts


@pytest.mark.parametrize("case", list(CASES))
def test_keelstone_tooling_survives_the_upstream_hook(render: Render, case: str) -> None:
    """The upstream hook removed scripts/ wholesale; Keelstone tooling lives there."""
    project = render(answers(case))
    assert (project / "scripts" / "agent_skills.py").is_file()
    assert not (project / "scripts" / "export_demo_html.py").exists()


@pytest.mark.parametrize(
    ("case", "present", "absent"),
    [
        ("defaults", ["taskiq_app.py", "taskiq_worker.py"], ["celery_app.py", "arq_app.py"]),
        ("api-only-celery-langgraph", ["celery_app.py"], ["taskiq_app.py", "taskiq_worker.py"]),
        ("arq-on-premise-llm", ["arq_app.py"], ["taskiq_app.py", "celery_app.py"]),
    ],
)
def test_task_backend_files(
    render: Render, case: str, present: list[str], absent: list[str]
) -> None:
    worker = render(answers(case)) / "backend" / "app" / "worker"
    for name in present:
        assert (worker / name).is_file(), name
    for name in absent:
        assert not (worker / name).exists(), name


@pytest.mark.parametrize("case", list(CASES))
def test_delivery_files_follow_the_answers(render: Render, case: str) -> None:
    project = render(answers(case))
    gitlab = CASES[case].get("ci_provider", "github") == "gitlab"
    assert (project / ".gitlab-ci.yml").is_file() is gitlab
    assert (project / ".github" / "workflows").is_dir() is not gitlab
    kubernetes = CASES[case].get("kubernetes", True)
    assert (project / "kubernetes").is_dir() is kubernetes


@pytest.mark.parametrize(
    ("case", "expected"),
    [
        (
            "defaults",
            {"fastapi", "pydantic", "building-pydantic-ai-agents", "qdrant-clients-sdk", "shadcn"},
        ),
        ("api-only-celery-langgraph", {"fastapi", "pydantic", "langchain-build-agent"}),
        (
            "arq-on-premise-llm",
            {"fastapi", "logfire-instrumentation", "vercel-react-best-practices"},
        ),
    ],
)
def test_skills_follow_the_components(render: Render, case: str, expected: set[str]) -> None:
    lock = tomllib.loads((render(answers(case)) / "skills.lock.toml").read_text(encoding="utf-8"))
    names = {entry["name"] for entry in lock["skill"]}
    assert expected <= names
    if CASES[case].get("vector_database", "qdrant") != "qdrant":
        assert not {n for n in names if n.startswith("qdrant")}
    if CASES[case].get("web_frontend", "react") == "none":
        assert "shadcn" not in names


def test_provider_requires_a_compatible_framework(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="requires Pydantic AI"):
        run_copy(
            str(ROOT),
            tmp_path,
            data={"ai_framework": "langgraph", "llm_provider": "openrouter"},
            defaults=True,
            unsafe=True,
            vcs_ref="HEAD",
            quiet=True,
        )


# --- Supply chain and deployment hardening -----------------------------------------------------

ROOT = Path(__file__).resolve().parents[1]
FULL_SHA_USE = re.compile(r"uses: [\w./-]+@[0-9a-f]{40} # v\d[\w.]*$")


def _template_default(name: str) -> str:
    """Default of a computed variable in copier.yml (its first YAML document)."""
    questions = next(yaml.safe_load_all((ROOT / "copier.yml").read_text(encoding="utf-8")))
    return str(questions[name]["default"])


def _workflow_problems(text: str) -> list[str]:
    """Pinning rules every GitHub workflow follows, the repository's and the generated ones."""
    problems = []
    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip().removeprefix("- ")
        local = stripped.startswith("uses: ./")
        if stripped.startswith("uses:") and not local and not FULL_SHA_USE.fullmatch(stripped):
            problems.append(f"{number}: action not pinned to a commit SHA: {stripped}")
        if re.search(r"\buv sync\b", line) and "--locked" not in line:
            problems.append(f"{number}: uv sync without --locked")
        if 'version: "latest"' in line:
            problems.append(f"{number}: unpinned tool version")
    workflow = yaml.safe_load(text)
    for name, job in workflow["jobs"].items():
        for step in job.get("steps", []):
            checkout = step.get("uses", "").startswith("actions/checkout@")
            keeps_token = (step.get("with") or {}).get("persist-credentials") is not False
            if checkout and keeps_token:
                problems.append(f"{name}: checkout keeps the token (persist-credentials)")
            if "${{" in step.get("run", ""):
                problems.append(f"{name}: expression inside run, use env instead")
    return problems


def test_repository_workflows_are_pinned() -> None:
    for path in (ROOT / ".github" / "workflows").glob("*.yml"):
        assert _workflow_problems(path.read_text(encoding="utf-8")) == [], path.name


def test_repository_ci_uses_the_tool_versions_of_the_template() -> None:
    env = yaml.safe_load((ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))
    assert env["env"]["UV_VERSION"] == _template_default("uv_version")
    assert env["env"]["BUN_VERSION"] == _template_default("bun_version")


@pytest.mark.parametrize("case", list(CASES))
def test_generated_pipelines_are_pinned(render: Render, case: str) -> None:
    project = render(answers(case))
    uv_version = _template_default("uv_version")
    for path in (project / ".github" / "workflows").glob("*.yml"):
        assert _workflow_problems(path.read_text(encoding="utf-8")) == [], path.name
    gitlab = project / ".gitlab-ci.yml"
    if gitlab.is_file():
        text = gitlab.read_text(encoding="utf-8")
        assert f'UV_VERSION: "{uv_version}"' in text
        assert re.findall(r"pip install (\S+)", text) == ['"uv==$UV_VERSION"'] * text.count(
            "pip install"
        )
        assert all("--locked" in line for line in text.splitlines() if "uv sync" in line)
    dockerfile = (project / "backend" / "Dockerfile").read_text(encoding="utf-8")
    assert f"ghcr.io/astral-sh/uv:{uv_version} " in dockerfile
    assert ".raise_for_status()" in dockerfile, "the health check fails on an error answer"
    assert not (project / "frontend" / "Dockerfile.playwright").exists()
    if gitlab.is_file():
        assert (project / "renovate.json").is_file()
        json.loads((project / "renovate.json").read_text(encoding="utf-8"))
    else:
        dependabot = yaml.safe_load(
            (project / ".github" / "dependabot.yml").read_text(encoding="utf-8")
        )
        ecosystems = {update["package-ecosystem"] for update in dependabot["updates"]}
        assert {"github-actions", "uv", "docker"} <= ecosystems


@pytest.mark.parametrize("case", list(CASES))
def test_production_compose_keeps_secrets_off_the_command_line(render: Render, case: str) -> None:
    project = render(answers(case))
    compose = (project / "docker-compose.prod.yml").read_text(encoding="utf-8")
    assert "--requirepass $" not in compose and '"-a"' not in compose
    assert '--forwarded-allow-ips="*"' not in compose
    # A production value is required, not replaced by a stand-in.
    for name in ("ACME_EMAIL", "TRAEFIK_DASHBOARD_AUTH", "DOMAIN", "POSTGRES_PASSWORD"):
        assert f"${{{name}:-" not in compose, name


def _environment(service: dict[str, Any]) -> dict[str, str]:
    """The environment of a Compose service, written as a list or as a mapping."""
    environment = service.get("environment") or {}
    if isinstance(environment, dict):
        return {name: str(value) for name, value in environment.items()}
    return dict(entry.split("=", 1) for entry in environment)


# Qdrant with each worker answer: the API and every worker service must send the key.
QDRANT_WORKERS = {
    "taskiq": {"taskiq_worker", "taskiq_scheduler"},
    "celery": {"celery_worker", "celery_beat"},
    "arq": {"arq_worker"},
}


@pytest.mark.parametrize("task_backend", list(QDRANT_WORKERS))
def test_production_qdrant_requires_its_key(render: Render, task_backend: str) -> None:
    """Qdrant runs with a required key, which the API and the workers send (issue 9)."""
    project = render({"project_name": "acme_service", "task_backend": task_backend})
    compose = yaml.safe_load((project / "docker-compose.prod.yml").read_text(encoding="utf-8"))
    services = compose["services"]
    required = _environment(services["qdrant"])["QDRANT__SERVICE__API_KEY"]
    # Compose stops on a missing or empty value (":?"), with a message naming the variable.
    assert re.fullmatch(r"\$\{QDRANT_API_KEY:\?QDRANT_API_KEY is required[^}]*\}", required)
    clients = {name for name, service in services.items() if "QDRANT_HOST" in _environment(service)}
    assert clients == {"app", *QDRANT_WORKERS[task_backend]}
    for name in clients:
        assert _environment(services[name])["QDRANT_API_KEY"] == required, name
    # Only the API and the workers reach Qdrant: it is alone on its own internal network.
    assert services["qdrant"]["networks"] == ["vector-store"]
    members = {name for name, service in services.items() if "vector-store" in service["networks"]}
    assert members == {"qdrant", *clients}
    assert compose["networks"]["vector-store"]["internal"] is True


@pytest.mark.parametrize("case", ["api-only-celery-langgraph", "arq-on-premise-llm"])
def test_production_compose_without_qdrant_has_no_qdrant_key(render: Render, case: str) -> None:
    compose = (render(answers(case)) / "docker-compose.prod.yml").read_text(encoding="utf-8")
    assert "QDRANT" not in compose and "vector-store" not in compose


QDRANT_STACKS = ["docker-compose.yml", "docker-compose.dev.yml", "docker-compose.prod.yml"]


@pytest.mark.parametrize("stack", QDRANT_STACKS)
def test_qdrant_health_check_uses_a_tool_of_its_image(render: Render, stack: str) -> None:
    """The Qdrant image has no curl: the check is the probe of Qdrant's own Compose file."""
    project = render(answers("defaults"))
    services = yaml.safe_load((project / stack).read_text(encoding="utf-8"))["services"]
    questions = next(yaml.safe_load_all((ROOT / "copier.yml").read_text(encoding="utf-8")))
    probe = services["qdrant"]["healthcheck"]["test"]
    assert probe == ["CMD-SHELL", questions["qdrant_health_check"]["default"]]
    assert "curl" not in json.dumps(probe)


@pytest.mark.parametrize("stack", ["docker-compose.yml", "docker-compose.dev.yml"])
def test_development_qdrant_listens_on_loopback_only(render: Render, stack: str) -> None:
    """Qdrant runs without a key in development: only this machine reaches it, over REST."""
    project = render(answers("defaults"))
    services = yaml.safe_load((project / stack).read_text(encoding="utf-8"))["services"]
    assert services["qdrant"]["ports"] == ["127.0.0.1:6333:6333"]


# The stacks that run on a developer's machine: the development stacks and the local rehearsal
# of production. docker-compose.prod.yml is a deployment and publishes its proxy on purpose.
LOCAL_STACKS = [
    "docker-compose.yml",
    "docker-compose.dev.yml",
    "docker-compose.frontend.yml",
    "docker-compose.prod-local.yml",
]


@pytest.mark.parametrize("case", list(CASES))
def test_local_stacks_publish_on_loopback_only(render: Render, case: str) -> None:
    """No port of a local stack is reachable from the network (issue 16)."""
    project = render(answers(case))
    loopback = _template_default("local_bind_address")
    assert loopback == "127.0.0.1"
    published = []
    for stack in LOCAL_STACKS:
        compose = yaml.safe_load((project / stack).read_text(encoding="utf-8")) or {}
        for name, service in (compose.get("services") or {}).items():
            for port in service.get("ports", []):
                # Short syntax only, "address:host port:container port": a mapping or a value
                # without an address would publish on every interface.
                assert isinstance(port, str) and port.count(":") == 2, (stack, name, port)
                assert port.split(":", 1)[0] == loopback, (stack, name, port)
                published.append((stack, name))
    assert ("docker-compose.dev.yml", "db") in published, "the check must see the stacks"
    if CASES[case].get("web_frontend", "react") != "none":
        assert ("docker-compose.frontend.yml", "frontend") in published
        frontend = (project / "docker-compose.frontend.yml").read_text(encoding="utf-8")
        assert "PUBLIC_HOST" not in frontend, "the browser reaches the API through localhost"
    # The API run on the host (make run) listens on the same address, and so does the command
    # it calls when run without one; the backend image passes 0.0.0.0 explicitly.
    makefile = (project / "Makefile").read_text(encoding="utf-8")
    assert f"server run --host {loopback} " in makefile
    assert "--host 0.0.0.0" not in makefile
    cli = (project / "backend" / "cli" / "commands.py").read_text(encoding="utf-8")
    assert f'@click.option("--host", default="{loopback}"' in cli
    dockerfile = (project / "backend" / "Dockerfile").read_text(encoding="utf-8")
    assert '"--host", "0.0.0.0"' in dockerfile


def _nginx_maps(conf: str) -> dict[str, tuple[str, dict[str, str]]]:
    """The ``map`` blocks of an nginx configuration: target variable -> (source, entries)."""
    maps: dict[str, tuple[str, dict[str, str]]] = {}
    for source, target, body in re.findall(r"map\s+(\$\w+)\s+(\$\w+)\s*\{([^}]*)\}", conf):
        entries = dict(line.split(None, 1) for line in body.splitlines() if line.split())
        maps[target] = (source, {key: value.rstrip(";").strip() for key, value in entries.items()})
    return maps


def _map_value(entries: dict[str, str], value: str) -> str:
    """What an nginx ``map`` gives for ``value``: an exact key, then a regular expression."""
    if value in entries:
        return entries[value]
    for key, result in entries.items():
        if key.startswith("~") and re.search(key[1:], value):
            return result
    return entries["default"]


def test_legacy_invitation_links_stay_out_of_the_frontend_logs(render: Render) -> None:
    """Links of the earlier form carry their token in the path (issue #11): nginx does not log
    them and their page sends no Referer, while the application still serves them."""
    project = render(answers("defaults"))
    conf = (project / "frontend" / "nginx.conf").read_text(encoding="utf-8")
    headers = (project / "frontend" / "security-headers.conf").read_text(encoding="utf-8")
    maps = _nginx_maps(conf)

    # The address as requested: $uri is /index.html once the application route has answered.
    source, legacy = maps["$legacy_link"]
    assert source == "$request_uri"
    _, logged = maps["$log_request"]
    _, policy = maps["$referrer_policy"]

    def outcome(path: str) -> tuple[str, str]:
        flag = _map_value(legacy, path)
        return _map_value(logged, flag), _map_value(policy, flag)

    for path in ["/invitations/abc", "/invitations/abc?x=1"]:
        assert outcome(path) == ("0", "no-referrer"), path
    for path in ["/invitations", "/invitations/", "/invitations?x=1", "/", "/assets/a.js"]:
        assert outcome(path) == ("1", "strict-origin-when-cross-origin"), path
    assert re.search(r"^\s*access_log\s+\S+\s+main\s+if=\$log_request;", conf, re.MULTILINE)
    assert re.search(r"add_header Referrer-Policy \$referrer_policy always;", headers)
    assert 'Referrer-Policy "' not in headers
    # The legacy page is served by the application route, like every other page.
    assert "try_files $uri /index.html;" in conf
    assert "location ~" not in conf
