"""Pasang rangka Mixamo yang SUDAH ada (hasil auto-rig karakter kita) ke karakter kita yang lain, tanpa auto-rigger Mixamo
(auto-rigger sering gagal "Unknown error while generating motion"): bobot kulit disalin dari badan rujukan lewat
transfer data titik terdekat. Keluaran = FBX berarmature "mixamorig:*" seperti unduhan Mixamo, siap dibaca mixamo_convert.py.

  "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b --python-expr \
     "import runpy;print(runpy.run_path(r'assets-src/blender/karakter/mixamo_reskin.py')['build']())"

Langkah per karakter: (1) impor FBX rangka rujukan (armature + badan); (2) skala rangka seragam agar tinggi badan rujukan =
tinggi karakter sasaran (rangka+badan rujukan ikut); (3) impor FBX sasaran pose-T (tpose_export.py); (4) salin bobot
(VGROUP_WEIGHTS, POLYINTERP_NEAREST, ruang dunia) dari badan rujukan ke tiap mesh sasaran; (5) mesh sasaran jadi anak
armature (+modifier), badan rujukan dihapus; (6) ekspor FBX (tekstur tertanam) ke assets-src/vendor/mixamo/karakter/<id>.fbx.
Rangka rujukan: pria → pria1, wanita → wanita1 (proporsi sejenis; "sarung tangan" jempol+telunjuk).
"""
import os
import bpy
from mathutils import Vector

ROOT = r'C:/Users/mocha/Documents/stadion-utama-riau-3d'
KARAKTER = os.path.join(ROOT, 'assets-src', 'vendor', 'mixamo', 'karakter')
UP = os.path.join(ROOT, 'assets-src', 'vendor', 'mixamo-up')
# id baru: (FBX sasaran pose-T, id rangka rujukan)
JOBS = {
    'pria3': ('pria-3', 'pria1'),
    'pria4': ('pria-4', 'pria1'),
    'wanita2': ('wanita-2', 'wanita1'),
    'wanita3': ('wanita-3', 'wanita1'),
}


def wipe():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)


def world_bbox(obs):
    pts = [o.matrix_world @ Vector(c) for o in obs for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def reskin(cid, target, rig):
    wipe()
    bpy.ops.import_scene.fbx(filepath=os.path.join(KARAKTER, f'{rig}.fbx'))
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    src_meshes = [o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.polygons) > 0]
    src = max(src_meshes, key=lambda o: len(o.data.polygons))
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(UP, f'{target}.fbx'))
    tgt = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    for o in tgt:
        o.parent = None
    bpy.context.view_layer.update()
    # tinggi dunia: rujukan vs sasaran → skala rangka seragam (rujukan ikut)
    lo_s, hi_s = world_bbox([src])
    lo_t, hi_t = world_bbox(tgt)
    k = (hi_t.z - lo_t.z) / max(1e-6, hi_s.z - lo_s.z)
    # skala di sekitar pijakan rujukan lalu sejajarkan pijakan & tengah dengan sasaran
    cs = Vector(((lo_s.x + hi_s.x) / 2, (lo_s.y + hi_s.y) / 2, lo_s.z))
    ct = Vector(((lo_t.x + hi_t.x) / 2, (lo_t.y + hi_t.y) / 2, lo_t.z))
    arm.scale = arm.scale * k
    bpy.context.view_layer.update()
    lo_s2, hi_s2 = world_bbox([src])
    cs2 = Vector(((lo_s2.x + hi_s2.x) / 2, (lo_s2.y + hi_s2.y) / 2, lo_s2.z))
    arm.location += ct - cs2
    bpy.context.view_layer.update()
    # salin bobot kulit
    bpy.ops.object.select_all(action='DESELECT')
    for o in tgt:
        o.select_set(True)
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    bpy.ops.object.data_transfer(use_reverse_transfer=False, vert_mapping='POLYINTERP_NEAREST', data_type='VGROUP_WEIGHTS',
                                 use_object_transform=True, layers_select_src='ALL', layers_select_dst='NAME')
    for o in tgt:
        o.parent = arm
        o.matrix_parent_inverse = arm.matrix_world.inverted()
        for m in [m for m in o.modifiers if m.type == 'ARMATURE']:
            o.modifiers.remove(m)
        o.modifiers.new('Armature', 'ARMATURE').object = arm
    for o in src_meshes:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for o in tgt:
        o.select_set(True)
    out = os.path.join(KARAKTER, f'{cid}.fbx')
    bpy.ops.export_scene.fbx(filepath=out, use_selection=True, object_types={'ARMATURE', 'MESH'}, path_mode='COPY', embed_textures=True,
                             add_leaf_bones=False, bake_anim=False)
    n_groups = sum(len(o.vertex_groups) for o in tgt)
    print('reskin', cid, 'skala', round(k, 3), 'mesh', [o.name for o in tgt], 'grup', n_groups)


def build():
    only = os.environ.get('RESKIN_ONLY')
    for cid, (target, rig) in JOBS.items():
        if only and cid not in only.split(','):
            continue
        reskin(cid, target, rig)
    return 'selesai'
