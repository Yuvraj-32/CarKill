"""Run inside Blender (or through the Blender plugin): builds and exports the scenery."""
import os, sys, importlib
import bpy
HERE = globals().get('HERE') or os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path: sys.path.insert(0, HERE)
import kit, scenery, city, toy, crown; [importlib.reload(m) for m in (kit, scenery, city, toy, crown)]
GROUPS = {**scenery.GROUPS, **city.GROUPS, **toy.GROUPS, **crown.GROUPS}
OUT = os.path.join(HERE, '..', 'client', 'assets', 'models'); os.makedirs(OUT, exist_ok=True)
result = {}
for g in globals().get('ONLY') or list(GROUPS):
    kit.reset(); objs = GROUPS[g](); path = os.path.normpath(os.path.join(OUT, g + '.glb')); kit.export(path, objs, uvs=g != 'toy')      # bricks have plain colours
    result[g] = {'tris': [kit.tris(o) for o in objs], 'size': [round(v, 2) for v in objs[0].dimensions], 'KB': os.path.getsize(path) // 1024}
