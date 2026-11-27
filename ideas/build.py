"""Build board.html from challenges/*.json. Run: python3 ideas/build.py"""
import json
from pathlib import Path

here = Path(__file__).parent
data = []
for f in sorted((here / "challenges").glob("*.json")):
    try:
        data.append(json.loads(f.read_text(encoding="utf-8")))
    except json.JSONDecodeError as e:
        print(f"skipping {f.name}: {e}")

blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
html = (here / "template.html").read_text(encoding="utf-8").replace("/*DATA*/[]", blob)
(here / "board.html").write_text(html, encoding="utf-8")
print(f"board.html: {len(data)} challenges, {sum(len(c['ideas']) for c in data)} ideas")
