"""Package the Strangers.chat source tree into a clean, downloadable zip.

Includes: src/, docs/, scripts/, root config files, AGENTS.md.
Excludes: node_modules, build output, deploy stage, dev databases, secrets
(.env), logs, caches, and platform artifacts.
Verifies the archive afterwards and prints a summary.
"""

import zipfile
from pathlib import Path

ROOT = Path("/home/z/my-project")
OUT = ROOT / "download" / "strangers-chat-source.zip"

EXCLUDE_DIRS = {
    "node_modules", ".next", ".zcode-site", ".git", "db", "cache",
    "tool-results", "skills", "upload", "download", "__pycache__",
}
EXCLUDE_FILES = {
    ".env", ".env.local", ".env.production", "dev.log",
    "tsconfig.tsbuildinfo", ".zcode-site.json", ".DS_Store",
}
EXCLUDE_SUFFIXES = (".db", ".db-wal", ".db-shm", ".log")


def included(path: Path) -> bool:
    rel = path.relative_to(ROOT)
    parts = rel.parts
    if any(part in EXCLUDE_DIRS for part in parts[:-1]):
        return False
    if path.is_file() and (path.name in EXCLUDE_FILES or path.name.endswith(EXCLUDE_SUFFIXES)):
        return False
    return True


def main() -> None:
    files = sorted(
        p for p in ROOT.rglob("*")
        if p.is_file() and included(p)
    )
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for f in files:
            zf.write(f, f.relative_to(ROOT))

    # Verification pass: reopen, count, spot-check key files, ensure nothing
    # forbidden slipped in.
    with zipfile.ZipFile(OUT) as zf:
        names = zf.namelist()
        bad = [n for n in names
               if n.startswith(("node_modules/", ".next/", "db/", "skills/"))
               or n in EXCLUDE_FILES
               or n.endswith(EXCLUDE_SUFFIXES)]
        required = [
            "package.json", "package-lock.json", "next.config.ts",
            "tsconfig.json", "AGENTS.md",
            "docs/DEPLOYMENT.md", "docs/d1-schema.sql", "docs/neon-schema.sql",
            "docs/firebase-rules.json", "docs/ARCHITECTURE.md",
            "scripts/api-smoke.sh",
            "src/app/page.tsx", "src/app/layout.tsx", "src/app/globals.css",
            "src/lib/server/container.ts", "src/lib/types.ts",
        ]
        missing = [n for n in required if n not in names]
        total_uncompressed = sum(i.file_size for i in zf.infolist())

    print(f"archive: {OUT}")
    print(f"entries: {len(names)} files")
    print(f"zip size: {OUT.stat().st_size / 1024:.0f} KB")
    print(f"uncompressed: {total_uncompressed / 1024 / 1024:.1f} MB")
    print(f"forbidden entries: {len(bad)}")
    print(f"missing required: {missing or 'none'}")
    top = sorted({n.split('/')[0] for n in names})
    print(f"top level: {', '.join(top)}")


if __name__ == "__main__":
    main()
