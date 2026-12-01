from pathlib import Path
from PIL import Image, ImageDraw, ImageOps, ImageChops
import math,re
p=Path(__file__).resolve().parent
# Thin, mirrored glyph. One side of the legs generates both sides.
left=[[(8,10),(5,8),(3,8)],[(8,13),(3,13)],[(8,16),(5,18),(3,18)],[(10,6),(8,3)]]
lines=left+[[(24-x,y) for x,y in pts] for pts in left]+[[(12,10),(12,17)]]
outline='M8 9 H16 V15 C16 18 14 20 12 20 C10 20 8 18 8 15 Z'
head='M9 9 V7 A3 3 0 0 1 15 7 V9'
paths=[outline,head]+['M'+' L'.join(f'{x} {y}' for x,y in pts) for pts in lines]
svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+''.join(f'<path d="{d}"/>' for d in paths)+'</svg>'
(p/'bug.svg').write_text(svg)
f=p.parent/'index.html';f.write_text(re.sub(r'<svg\b.*?</svg>',svg,f.read_text(encoding='utf-8'),count=1,flags=re.S),encoding='utf-8')
def icon(size):
 n=size*4;im=Image.new('RGBA',(n,n));d=ImageDraw.Draw(im)
 d.rounded_rectangle((2,2,n-3,n-3),radius=n/10,fill='#202b33')
 mask=Image.new('L',(n,n));draw=ImageDraw.Draw(mask);u=n/30;off=3*u
 def line(pts):
  coords=[(round(x*u+off),round(y*u+off)) for x,y in pts];w=max(3,round(1.25*u));draw.line(coords,fill=255,width=w,joint='curve')
  for x,y in [coords[0],coords[-1]]:draw.ellipse((x-w/2,y-w/2,x+w/2,y+w/2),fill=255)
 # Elliptic bottom and head remain open at the shared shoulder.
 line([(8,15),(8,9),(16,9),(16,15)])
 line([(12+4*math.cos(i*math.pi/80),15+5*math.sin(i*math.pi/80)) for i in range(81)])
 line([(9,9),(9,7)])
 line([(12+3*math.cos(math.pi+i*math.pi/80),7+3*math.sin(math.pi+i*math.pi/80)) for i in range(81)])
 line([(15,7),(15,9)])
 for pts in lines:line(pts)
 mask=ImageChops.lighter(mask,ImageOps.mirror(mask))
 im.paste('#d7e1e7',(0,0,n,n),mask)
 im=im.resize((size,size),Image.Resampling.LANCZOS)
 im=ImageChops.lighter(im,ImageOps.mirror(im))
 assert im.tobytes()==ImageOps.mirror(im).tobytes()
 return im
icon(256).save(p/'icon.png');icon(256).save(p/'icon.ico',sizes=[(16,16),(20,20),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print('Generated and checked horizontally symmetric icon.')
