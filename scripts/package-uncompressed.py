"""Package Strangers.chat as an UNCOMPRESSED (store-mode) zip: every file
byte-for-byte original, no deflate. Verifies each archived member against the
source on disk with SHA-256 and prints the proof.
"""

import hashlib
import zipfile
from pathlib import Path

ROOT = Path("/home/z/my-project")
OUT = ROOT / "download" / "strangers-chat-source-uncompressed.zip"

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
    if any(part in EXCLUDE_DIRS for part in rel.parts[:-1]):
        return False
    if path.is_file() and (path.name in EXCLUDE_FILES or path.name.endswith(EXCLUDE_SUFFIXES)):
        return False
    return True


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> None:
    files = sorted(p for p in ROOT.rglob("*") if p.is_file() and included(p))

    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_STORED) as zf:
        for f in files:
            zf.write(f, f.relative_to(ROOT))

    # Verification: every member byte-identical to the file on disk.
    identical = 0
    mismatched = []
    with zipfile.ZipFile(OUT) as zf:
        names = zf.namelist()
        for name in names:
            disk = (ROOT / name).read_bytes()
            archived = zf.read(name)
            if sha256(disk) == sha256(archived):
                identical += 1
            else:
                mismatched.append(name)
        methods = {i.compress_type for i in zf.infolist()}
        total = sum(i.file_size for i in zf.infolist())

    print(f"archive: {OUT}")
    print(f"files: {len(names)} — identical to source: {identical}, mismatched: {len(mismatched)}")
    print(f"compression methods used: {methods} (0 = STORED, no compression)")
    print(f"original bytes in archive: {total / 1024:.1f} KB")
    print(f"archive size on disk: {OUT.stat().st_size / 1024:.1f} KB")
    if mismatched:
        print("MISMATCHED:", mismatched)

    # Sample checksum receipts for spot-checking.
    print("\nsample SHA-256 (disk == archive):")
    for name in names[:3]:
        print(f"  {name}: {sha256((ROOT / name).read_bytes())[:16]}…")


if __name__ == "__main__":
    main()
