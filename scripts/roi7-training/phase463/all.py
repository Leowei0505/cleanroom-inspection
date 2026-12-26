"""Replay all methods and resume completed reports."""
import subprocess,sys
from pathlib import Path
folder=Path(__file__).parent
r=subprocess.run([sys.executable,str(folder/'run.py')],check=True,capture_output=True,text=True,encoding="utf8",errors="replace")
sig=r.stdout.splitlines()[0].split()[-1]
print(r.stdout)
subprocess.run([sys.executable,str(folder/'fusion.py'),sig],check=True)
