"""Ekspor karakter kita ke FBX berpose-T untuk diunggah ke Mixamo (auto-rigger butuh lengan terentang).
Blender: -b --python-expr "import runpy;print(runpy.run_path(r'<skrip>')['build']())"
Keluaran: assets-src/vendor/mixamo-up/<id>.fbx (tidak di-commit; assets-src/vendor/*/ di-.gitignore)."""
import os
import bmesh
import shutil
import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__) if '__file__' in globals() else '.', '..', '..', '..'))
ROOT = r'C:/Users/mocha/Documents/stadion-utama-riau-3d'
CHARS = {  # id: (glb, {sisi: (lengan atas, lengan bawah, tangan)}, +X = kiri karakter di Blender)
    'pria-g': ('orang/kasual-pria-g', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'pria-k': ('orang/pekerja-pria', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'pria-3': ('orang/kasual-pria-k', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'pria-4': ('orang/dokter-pria', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'wanita-2': ('orang/lansia-wanita', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'wanita-3': ('orang/polisi-wanita', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
    'wanita-g': ('orang/kasual-wanita-g', {'L': ('bip L UpperArm', 'bip L Forearm', 'bip L Hand'), 'R': ('bip R UpperArm', 'bip R Forearm', 'bip R Hand')}),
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


PALET = {'pria-g': 'biru-sawo', 'pria-k': 'gelap-sawo', 'wanita-g': 'biru-sawo',
         'pria-3': 'krem-sawo', 'pria-4': 'abu-terang', 'wanita-2': 'abu-sawo', 'wanita-3': 'navy-sawo'}  # Orang: warna dari palet UV (tanpa material di GLB)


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


RAMBUT = [(0.87, 0.66, 0.39), (0.89, 0.72, 0.49), (0.93, 0.81, 0.66)]  # kotak palet rambut pirang Orang


def pisah_rambut(ob, cid, palet):
    """wanita-g: rambut menyatu di badan → pisahkan jadi objek 'hair_<id>' (H5 konverter menghapusnya lewat nama).
    Wajah di kepala (z di atas leher) yang warna palet-nya = kotak rambut."""
    img = bpy.data.images.load(f'{ROOT}/public/models/orang/palet-{palet}.png')
    w, h = img.size
    px = list(img.pixels)
    me = ob.data
    uv = me.uv_layers[0].data
    top = max(v.co.z for v in me.vertices)
    pilih = []
    for p in me.polygons:
        z = sum(me.vertices[i].co.z for i in p.vertices) / len(p.vertices)
        if z < top - 0.28:
            continue
        u = sum(uv[l].uv[0] for l in p.loop_indices) / len(p.loop_indices)
        v = sum(uv[l].uv[1] for l in p.loop_indices) / len(p.loop_indices)
        i = (min(h - 1, int(v * h)) * w + min(w - 1, int(u * w))) * 4
        c = tuple(round(px[i + k], 2) for k in range(3))
        if c in RAMBUT:
            pilih.append(p.index)
    n = len(pilih)
    if not n:
        return
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        f.select = False
    for i in pilih:
        bm.faces[i].select = True
    bm.select_flush_mode()
    bmesh.update_edit_mesh(ob.data)
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in bpy.context.selected_objects:
        if o is not ob:
            o.name = o.data.name = f'hair_{cid}'
            m = o.data.materials[0].copy()  # material sendiri: Mixamo menyatukan mesh yang berbagi material
            m.name = 'hair'
            o.data.materials[0] = m
    print('rambut dipisah', cid, n, 'segitiga')


def build():
    out = os.path.join(ROOT, 'assets-src', 'vendor', 'mixamo-up')
    os.makedirs(out, exist_ok=True)
    only = os.environ.get('TPOSE_ONLY')
    for cid, (glb, sides) in CHARS.items():
        if only and cid not in only.split(','):
            continue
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
        if cid == 'wanita-g':
            pisah_rambut(meshes[0], cid, PALET[cid])
            meshes = [o for o in bpy.data.objects if o.type == 'MESH']
        # aksesori kaku (kacamata, stetoskop) digabung ke badan: auto-rigger Mixamo kadang gagal pada mesh terpisah;
        # mesh rambut tetap terpisah (konverter menghapusnya untuk varian hijab)
        gabung = [o for o in meshes if 'hair' not in o.name.lower()]
        if len(gabung) > 1:
            utama = max(gabung, key=lambda o: len(o.data.polygons))
            bpy.ops.object.select_all(action='DESELECT')
            for o in gabung:
                o.select_set(True)
            bpy.context.view_layer.objects.active = utama
            bpy.ops.object.join()
            meshes = [o for o in bpy.data.objects if o.type == 'MESH']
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
