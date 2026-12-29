"""kit.py — small modelling toolkit used by every Wreckoning asset script.
Geometry is written in GAME coordinates (x right-left, y up, z forward) and
converted to Blender's axes here, so numbers match shared/vehicles.mjs."""
import bpy, bmesh, math
from mathutils import Vector

TAU = math.tau
B = lambda p: Vector((p[0], -p[2], p[1]))

def reset():
    if bpy.context.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for d in list(coll):
            if d.users == 0: coll.remove(d)

MATS = {  # name: (colour, metallic, roughness, emission)
    'Paint':     ((0.55, 0.06, 0.04), 0.35, 0.32, None),
    'Chrome':    ((0.78, 0.79, 0.80), 1.0, 0.13, None),
    'Steel':     ((0.23, 0.22, 0.21), 0.9, 0.48, None),
    'DarkMetal': ((0.035, 0.035, 0.038), 0.6, 0.55, None),
    'Glass':     ((0.012, 0.016, 0.020), 0.2, 0.05, None),
    'Rubber':    ((0.018, 0.018, 0.019), 0.0, 0.86, None),
    'Whitewall': ((0.72, 0.69, 0.62), 0.0, 0.6, None),
    'Leather':   ((0.10, 0.045, 0.02), 0.0, 0.6, None),
    'Canvas':    ((0.17, 0.155, 0.10), 0.0, 0.93, None),
    'Wood':      ((0.20, 0.10, 0.045), 0.0, 0.72, None),
    'Rock':      ((0.36, 0.33, 0.29), 0.0, 0.95, None),
    'Bark':      ((0.13, 0.095, 0.07), 0.0, 0.95, None),
    'Leaf':      ((0.10, 0.17, 0.05), 0.0, 0.85, None),
    'Hazard':    ((0.75, 0.42, 0.02), 0.0, 0.6, None),
    'Lamp':      ((1.0, 0.8, 0.5), 0.0, 0.3, (1.0, 0.6, 0.25, 4.0)),
    'Headlight': ((1.0, 0.93, 0.78), 0.0, 0.2, (1.0, 0.85, 0.6, 3.0)),
    'Taillight': ((0.6, 0.02, 0.01), 0.0, 0.25, (1.0, 0.05, 0.02, 2.0)),
}
def mat(name):
    m = bpy.data.materials.get(name)
    if m: return m
    c, metal, rough, em = MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if em: b.inputs['Emission Color'].default_value = (*em[:3], 1); b.inputs['Emission Strength'].default_value = em[3]
    m.diffuse_color = (*c, 1); m.metallic = metal; m.roughness = rough
    return m

def make(name, verts, faces, material, smooth=True, parent=None, bevel=0, solidify=0, mirror=False):
    me = bpy.data.meshes.new(name); me.from_pydata([B(v) for v in verts], [], faces)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    me.materials.append(mat(material))
    for p in me.polygons: p.use_smooth = smooth
    if solidify: m = o.modifiers.new('s', 'SOLIDIFY'); m.thickness = solidify; m.offset = -1
    if mirror: o.modifiers.new('m', 'MIRROR').use_axis = (True, False, False)
    if bevel:
        m = o.modifiers.new('b', 'BEVEL'); m.width = bevel; m.segments = 2; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(40)
    if parent: o.parent = parent
    return o

def loft(name, rings, material, cap=True, closed=True, **kw):
    n = len(rings[0]); v = [p for r in rings for p in r]; f = []
    for i in range(len(rings) - 1):
        for j in range(n if closed else n - 1):
            k = (j + 1) % n; f.append((i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j))
    if cap: f += [tuple(range(n))[::-1], tuple(range((len(rings) - 1) * n, len(rings) * n))]
    return make(name, v, f, material, **kw)

def spow(v, e): return math.copysign(abs(v) ** e, v)

def smooth_keys(keys, count):
    """Catmull-Rom resample of a list of equal-length tuples."""
    out = []
    for i in range(count):
        t = i / (count - 1) * (len(keys) - 1); k = min(int(t), len(keys) - 2); u = t - k
        p = [keys[max(0, min(len(keys) - 1, k + d))] for d in (-1, 0, 1, 2)]
        out.append(tuple(0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3) for a, b, c, d in zip(*p)))
    return out

def ring_xy(z, hw, y0, y1, e=0.62, n=36):
    """Super-ellipse cross-section standing across the car."""
    cy, hh = (y0 + y1) / 2, (y1 - y0) / 2
    return [(hw * spow(math.cos(a), e), cy + hh * spow(math.sin(a), e), z) for a in (TAU * i / n for i in range(n))]

def ring_xz(y, hw, hl, cz, e=0.55, n=56):
    """Super-ellipse seen from above, points evenly spaced so window edges stay straight."""
    fine = [(hw * spow(math.cos(a), e), cz + hl * spow(math.sin(a), e)) for a in (TAU * i / (n * 12) for i in range(n * 12 + 1))]
    d = [0.0]
    for p, q in zip(fine, fine[1:]): d.append(d[-1] + math.hypot(q[0] - p[0], q[1] - p[1]))
    out, j = [], 0
    for i in range(n):
        t = d[-1] * i / n
        while d[j + 1] < t: j += 1
        u = (t - d[j]) / max(1e-9, d[j + 1] - d[j]); out.append((fine[j][0] + (fine[j + 1][0] - fine[j][0]) * u, y, fine[j][1] + (fine[j + 1][1] - fine[j][1]) * u))
    return out

def box(name, c, s, material, bevel=0.012, rx=0, **kw):
    v = []
    for x in (-1, 1):
        for y in (-1, 1):
            for z in (-1, 1):
                py, pz = y * s[1] / 2, z * s[2] / 2
                v.append((c[0] + x * s[0] / 2, c[1] + py * math.cos(rx) - pz * math.sin(rx), c[2] + py * math.sin(rx) + pz * math.cos(rx)))
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return make(name, v, f, material, smooth=False, bevel=bevel, **kw)

def tube(name, pts, r, material, n=10, cap=True, **kw):
    rings = []; pts = [Vector(p) for p in pts]; ref = Vector((0.0, 1.0, 0.0))
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = t.cross(ref if abs(t.dot(ref)) < 0.95 else Vector((1, 0, 0))).normalized(); up = side.cross(t)
        rr = r[i] if isinstance(r, (list, tuple)) else r
        rings.append([tuple(p + side * math.cos(a) * rr + up * math.sin(a) * rr) for a in (TAU * k / n for k in range(n))])
    return loft(name, rings, material, cap=cap, **kw)

def revolve(name, profile, c, axis, material, n=24, **kw):
    """profile: (distance along axis, radius) pairs. axis 'x', 'y' or 'z'."""
    rings = []
    for d, r in profile:
        ring = []
        for k in range(n):
            a = TAU * k / n; u, w = max(r, 1e-4) * math.cos(a), max(r, 1e-4) * math.sin(a)
            p = {'x': (d, u, w), 'y': (u, d, w), 'z': (u, w, d)}[axis]; ring.append((c[0] + p[0], c[1] + p[1], c[2] + p[2]))
        rings.append(ring)
    return loft(name, rings, material, **kw)

def windows(obj, rings, ref, test, material='Glass', inset=0.022, depth=0.014):
    """Turn blocks of a loft's quads into recessed glass. test(x, z, y): x,z are the column's
    position on ring `ref`, y the row's height, so every pane has clean straight edges."""
    n = len(rings[0]); me = obj.data; me.materials.append(mat(material)); bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table(); groups = {}
    for i in range(len(rings) - 1):
        y = (rings[i][0][1] + rings[i + 1][0][1]) / 2
        for j in range(n):
            a, b = rings[ref][j], rings[ref][(j + 1) % n]; g = test((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, y)
            if g: groups.setdefault(g, []).append(bm.faces[i * n + j])
    for fs in groups.values():
        bmesh.ops.inset_region(bm, faces=fs, thickness=inset, depth=-depth, use_even_offset=True, use_boundary=True)
        for f in fs: f.material_index = len(me.materials) - 1
    bm.to_mesh(me); bm.free()

def finish(root_name, objs, dirt=True, ao_distance=0.5, angle=38):
    """Apply modifiers, join by nothing-but-need, bake AO + road dirt into vertex colours."""
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = root_name; o.data.name = root_name
    me = o.data
    try:
        with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]): bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    except Exception: pass
    bake_ao(o, dirt, ao_distance)
    return o

QUALITY = {"rays": 40}      # lower while iterating

def bake_ao(o, dirt=True, distance=0.5):
    from mathutils.bvhtree import BVHTree
    rays = QUALITY["rays"]; me = o.data; bm = bmesh.new(); bm.from_mesh(me); tree = BVHTree.FromBMesh(bm); bm.free()
    g = (math.sqrt(5) - 1) / 2; dirs = []
    for i in range(rays):
        z = (i + 0.5) / rays; r = math.sqrt(1 - z * z); dirs.append((r * math.cos(TAU * i * g), r * math.sin(TAU * i * g), z))
    col = me.color_attributes.get('Color') or me.color_attributes.new('Color', 'BYTE_COLOR', 'POINT')
    for v in me.vertices:
        n = v.normal; t = n.orthogonal().normalized(); b = n.cross(t); hit = 0.0; p = v.co + n * 0.006
        for x, y, z in dirs:
            d = t * x + b * y + n * z
            if d.z < 0 and p.z + d.z * distance < 0: hit += 0.5; continue          # the ground also blocks light
            h = tree.ray_cast(p, d, distance)
            if h[0]: hit += 1 - (h[3] / distance) * 0.6
        ao = max(0.18, 1 - hit / rays * 1.05)
        c = [ao, ao, ao]
        if dirt:
            k = max(0, min(1, (0.85 - v.co.z) / 0.6)) * 0.45 * (0.6 + 0.4 * math.sin(v.co.x * 9.1 + v.co.y * 5.3) * math.sin(v.co.y * 7.7))
            c = [ao * (1 - k + k * d) for d in (0.62, 0.5, 0.36)]
        col.data[v.index].color = (*c, 1)
    me.color_attributes.render_color_index = me.color_attributes.active_color_index = 0

def tris(o): o.data.calc_loop_triangles(); return len(o.data.loop_triangles)

def low_copy(o, ratio, name):
    """Lighter version for distance and Low quality; keeps materials and baked shading."""
    c = o.copy(); c.data = o.data.copy(); c.name = c.data.name = name; bpy.context.scene.collection.objects.link(c)
    m = c.modifiers.new('d', 'DECIMATE'); m.ratio = ratio
    bpy.ops.object.select_all(action='DESELECT'); c.select_set(True); bpy.context.view_layer.objects.active = c; bpy.ops.object.convert(target='MESH'); c.data.validate()
    return c

def export(path, objs, uvs=False):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=False, export_texcoords=uvs,
                              export_normals=True, export_vertex_color='ACTIVE', export_animations=False, export_cameras=False, export_lights=False)

def box_uv(o, metres=1.0):
    """UVs projected along each face's main axis, 1 unit = `metres`; textures keep real-world size."""
    me = o.data; uv = me.uv_layers.get('UVMap') or me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        n = p.normal; a = max(range(3), key=lambda i: abs(n[i]))
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co; uv.data[li].uv = [(c.y, c.z), (c.x, c.z), (c.x, c.y)][a]; uv.data[li].uv = uv.data[li].uv / metres
