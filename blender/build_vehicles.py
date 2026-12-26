"""Run inside Blender (or through the Blender plugin): builds, exports and saves the vehicles.
Set TYPES first to build only some of them."""
import os, sys, math, importlib
import bpy
HERE = globals().get('HERE') or os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path: sys.path.insert(0, HERE)
import kit, cars; importlib.reload(kit); importlib.reload(cars)
OUT = os.path.join(HERE, '..', 'client', 'assets', 'models'); os.makedirs(OUT, exist_ok=True)
result = {}
for t in globals().get('TYPES') or list(cars.BUILD):
    kit.reset(); body = cars.BUILD[t](); wheel = cars.build_wheel(t)
    lows = [kit.low_copy(body, .22, t + '_body_low'), kit.low_copy(wheel, .30, t + '_wheel_low')]
    path = os.path.normpath(os.path.join(OUT, t + '.glb')); kit.export(path, [body, wheel] + lows)
    result[t] = {'tris': [kit.tris(o) for o in (body, wheel, *lows)], 'KB': os.path.getsize(path) // 1024}
