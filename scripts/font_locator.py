import os,struct,subprocess,sys
from pathlib import Path
from PIL import ImageFont
class FontNotFound(Exception): pass

def _cmap(path,index=0):
 b=Path(path).read_bytes()
 if b[:4]==b'ttcf':
  count=struct.unpack_from('>I',b,8)[0]
  if not 0<=index<count: raise ValueError('字体集合索引越界')
  base=struct.unpack_from('>I',b,12+4*index)[0]
 elif b[:4] in (b'\x00\x01\x00\x00',b'OTTO',b'true',b'typ1'): base=0
 else: raise ValueError('不支持的字体文件')
 tables={}; n=struct.unpack_from('>H',b,base+4)[0]
 for i in range(n):
  p=base+12+16*i; tag=b[p:p+4]; off,length=struct.unpack_from('>II',b,p+8); tables[tag]=(off,length)
 if b'cmap' not in tables: raise ValueError('字体没有 cmap 表')
 o,_=tables[b'cmap']; cnt=struct.unpack_from('>H',b,o+2)[0]; subs=[]
 for i in range(cnt):
  _,_,off=struct.unpack_from('>HHI',b,o+4+8*i); fmt=struct.unpack_from('>H',b,o+off)[0]; subs.append((fmt,o+off))
 def has(cp):
  for fmt,p in subs:
   if fmt==12:
    ng=struct.unpack_from('>I',b,p+12)[0]
    for j in range(ng):
     a,z,g=struct.unpack_from('>III',b,p+16+12*j)
     if a<=cp<=z:return g+(cp-a)!=0
   elif fmt==4 and cp<=0xffff:
    seg=struct.unpack_from('>H',b,p+6)[0]//2; q=p+14
    ends=struct.unpack_from('>'+('H'*seg),b,q); starts=struct.unpack_from('>'+('H'*seg),b,q+2*seg+2)
    for j,(a,z) in enumerate(zip(starts,ends)):
     if a<=cp<=z:
      delta=struct.unpack_from('>h',b,q+4*seg+2+2*j)[0]; rb=q+6*seg+2; rp=rb+2*j; ro=struct.unpack_from('>H',b,rp)[0]
      if ro==0:return (cp+delta)&65535!=0
      gp=rp+ro+2*(cp-a); return gp+2<=len(b) and struct.unpack_from('>H',b,gp)[0]!=0
  return False
 return has

def candidates():
 search=os.environ.get('SKILL_FONT_SEARCH_DIRS')
 if search is not None:
  for root in search.split(os.pathsep):
   p=Path(root).expanduser()
   if p.exists():
    for f in p.rglob('*'):
     if f.suffix.lower() in ('.ttf','.otf','.ttc','.otc'):yield f,0
  return
 explicit=os.environ.get('SKILL_CJK_FONT')
 if explicit: yield Path(explicit).expanduser(),0
 try:
  r=subprocess.run(['fc-list',':lang=zh','file'],capture_output=True,text=True,timeout=5)
  for line in r.stdout.splitlines():
   p=Path(line.strip().split(':')[0])
   if p.exists():yield p,0
 except (OSError,subprocess.SubprocessError):pass
 for root in (Path('/usr/share/fonts'),Path('/System/Library/Fonts'),Path.home()/'Library/Fonts'):
  if root.exists():
   for f in root.rglob('*'):
    if f.suffix.lower() in ('.ttf','.otf','.ttc','.otc'):yield f,0
 fallback=Path.home()/'.cache/workbuddy-fonts/NotoSansSC.ttf'
 if fallback.exists():yield fallback,0

def resolve_font(text,explicit=None,*,report_missing=True):
 paths=[]
 if explicit: paths.append((Path(explicit).expanduser(),0))
 elif os.environ.get('SKILL_CJK_FONT'):paths.append((Path(os.environ['SKILL_CJK_FONT']).expanduser(),0))
 paths.extend(candidates()); seen=set(); required={ord(c) for c in text if not c.isspace()}
 missing_by_candidate=[]
 for p,index in paths:
  try:
   key=(str(p),index)
   if key in seen:continue
   seen.add(key); has=_cmap(p,index)
   if all(has(cp) for cp in required):return p,index
   missing=''.join(chr(cp) for cp in sorted(required) if not has(cp))
   if missing:missing_by_candidate.append(missing)
  except (OSError,ValueError,IndexError,struct.error):continue
 if missing_by_candidate and report_missing:
  print('MISSING_GLYPHS: '+missing_by_candidate[-1],file=sys.stderr)
 raise FontNotFound('FONT_NOT_FOUND')

def load_font(size,text,explicit=None,*,report_missing=True):
 path,index=resolve_font(text,explicit,report_missing=report_missing)
 try:return ImageFont.truetype(str(path),size,index=index)
 except TypeError:return ImageFont.truetype(str(path),size)
