"""Dependency-free checks for the repository's current documentation/configuration."""
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parents[1]
skill = root / ".agents/skills/wc-payment-git-workflow/SKILL.md"
text = skill.read_text()
assert text.startswith("---\n"), "Missing skill frontmatter"
frontmatter = text.split("---", 2)[1]
assert re.search(r"^name: wc-payment-git-workflow$", frontmatter, re.M)
assert re.search(r"^description: \S.+$", frontmatter, re.M)
assert str(skill.relative_to(root)) in (root / "AGENTS.md").read_text()
assert ".env.local" in (root / ".gitignore").read_text().splitlines()
tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
assert not any(Path(p).name == ".env.local" for p in tracked if p), "Local configuration is tracked"
for filename in tracked:
    if filename.endswith((".md", ".yml", ".yaml")):
        assert not re.search(r"/home/[^/\s]+/", (root / filename).read_text()), filename
print("Repository configuration is valid")
