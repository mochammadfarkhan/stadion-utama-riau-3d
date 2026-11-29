"""Ekspor karakter kita ke FBX berpose-T untuk diunggah ke Mixamo (auto-rigger butuh lengan terentang).
Blender: -b --python-expr "import runpy;print(runpy.run_path(r'<skrip>')['build']())"
Keluaran: assets-src/vendor/mixamo-up/<id>.fbx (tidak di-commit; assets-src/vendor/*/ di-.gitignore)."""
import os
import shutil
import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__) if '__file__' in globals() else '.', '..', '..', '..'))
ROOT = r'C:/Users/mocha/Documents/stadion-utama-riau-3d'
CHARS = {  # id: (glb, {sisi: (lengan atas, lengan bawah, tangan)}, +X = kiri karakter di Blender)
    'pria-g': ('orang/kasual-pria-g', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'pria-k': ('orang/pekerja-pria', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'hijab-a': ('karakter/preset-tactical_hijab', {'L': ('shoulderL', 'elbowL', 'handL'), 'R': ('shoulderR', 'elbowR', 'handR')}),
    'hijab-b': ('karakter/preset-cardigan_hijab', {'L': ('shoulderL', 'elbowL', 'handL'), 'R': ('shoulderR', 'elbowR', 'handR')}),
}


def aim(arm, bone, tail_name, target):
    """Putar tulang (ruang dunia, di kepalanya) sehingga arah kepala→kepala `tail_name` sejajar `target`."""
    pb = arm.pose.bones[bone]
    bpy.context.view_layer.update()
    head = arm.matrix_world @ pb.head
    tip = arm.matrix_world @ arm.pose.bones[tail_name].head
    q = (tip - head).rotation_difference(target)
    m = pb.matrix.copy()
    loc = m.translation.copy()
    m = q.to_matrix().to_4x4() @ m
    m.translation = loc
    pb.matrix = m
    bpy.context.view_layer.update()


PALET = {'pria-g': 'biru-sawo', 'pria-k': 'gelap-sawo'}  # Orang: warna dari palet UV (tanpa material di GLB)


def pasang_tekstur(me, cid, tmp):
    """Satu material berisi SATU tekstur warna (Mixamo hanya membawa UV + tekstur; warna verteks hilang)."""
    path = os.path.join(tmp, f'{cid}.png')
    if cid in PALET:
        shutil.copy(f'{ROOT}/public/models/orang/palet-{PALET[cid]}.png', path)
    else:
        img = next((n.image for m in me.materials if m and m.node_tree for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image), None)
        if img is None:
            return
        img.update()
        img.filepath_raw = path
        img.file_format = 'PNG'
        img.save_render(path)
        # catatan: warna verteks (mis. kain hijab) hilang di Mixamo; hasilnya tudung putih (dibiarkan)
    mat = bpy.data.materials.new(cid)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(path)
    tex.interpolation = 'Closest' if cid in PALET else 'Linear'
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    me.materials.clear()
    me.materials.append(mat)


def build():
    out = os.path.join(ROOT, 'assets-src', 'vendor', 'mixamo-up')
    os.makedirs(out, exist_ok=True)
    for cid, (glb, sides) in CHARS.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=f'{ROOT}/public/models/{glb}.glb')
        arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
        meshes = [o for o in bpy.data.objects if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers)]
        for o in [o for o in bpy.data.objects if o.type == 'MESH' and o not in meshes]:
            bpy.data.objects.remove(o)
        for side, (up, fore, hand) in sides.items():
            sign = 1 if side == 'L' else -1
            tgt = Vector((sign, 0, 0))
            aim(arm, up, fore, tgt)
            aim(arm, fore, hand, tgt)
        bpy.context.view_layer.update()
        for me in meshes:  # terapkan pose ke geometri
            bpy.context.view_layer.objects.active = me
            for md in list(me.modifiers):
                if md.type == 'ARMATURE':
                    bpy.ops.object.modifier_apply(modifier=md.name)
        bpy.data.objects.remove(arm)
        tmp = os.path.join(out, '_tex')
        os.makedirs(tmp, exist_ok=True)
        for me in meshes:
            pasang_tekstur(me.data, cid, tmp)
        for me in meshes:
            me.parent = None
            me.vertex_groups.clear()
        bpy.ops.object.select_all(action='DESELECT')
        for me in meshes:
            me.select_set(True)
        bpy.ops.export_scene.fbx(filepath=os.path.join(out, f'{cid}.fbx'), use_selection=True, path_mode='COPY', embed_textures=True,
                                 axis_forward='-Z', axis_up='Y', object_types={'MESH'})
        print('ok', cid)
    return 'selesai'
