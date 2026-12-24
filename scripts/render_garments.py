
from PIL import Image, ImageDraw, ImageFilter
import math
S = 3  # supersample
W, H = 900, 1100

def shade(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)

def render(name, kind, color, accent=None):
    img = Image.new("RGB", (W*S, H*S), (244, 245, 247))
    d = ImageDraw.Draw(img)
    # soft shadow
    sh = Image.new("L", img.size, 0)
    sd = ImageDraw.Draw(sh)
    cx = W*S//2
    def P(pts): return [(cx + x*S, y*S) for x, y in pts]

    if kind == "coat":
        body = [(-170,180),(170,180),(195,900),(60,915),(0,905),(-60,915),(-195,900)]
        sl_l = [(-170,180),(-250,210),(-300,760),(-215,775),(-185,420)]
        sl_r = [(170,180),(250,210),(300,760),(215,775),(185,420)]
        top = 180
    elif kind == "crew":
        body = [(-190,230),(190,230),(200,820),(-200,820)]
        sl_l = [(-190,230),(-300,270),(-420,560),(-330,600),(-200,400)]
        sl_r = [(190,230),(300,270),(420,560),(330,600),(200,400)]
        top = 230
    elif kind == "shirt":
        body = [(-185,220),(185,220),(200,860),(-200,860)]
        sl_l = [(-185,220),(-295,260),(-410,600),(-320,640),(-195,420)]
        sl_r = [(185,220),(295,260),(410,600),(320,640),(195,420)]
        top = 220
    elif kind == "hoodie":
        body = [(-195,250),(195,250),(205,830),(-205,830)]
        sl_l = [(-195,250),(-305,290),(-420,640),(-325,675),(-205,430)]
        sl_r = [(195,250),(305,290),(420,640),(325,675),(205,430)]
        top = 250
    elif kind == "cardigan":
        body = [(-185,225),(185,225),(195,840),(-195,840)]
        sl_l = [(-185,225),(-295,265),(-415,620),(-320,655),(-195,420)]
        sl_r = [(185,225),(295,265),(415,620),(320,655),(195,420)]
        top = 225
    elif kind == "vest":
        body = [(-175,215),(175,215),(190,850),(-190,850)]
        sl_l = sl_r = None
        top = 215

    if kind == "hoodie":
        sd.chord([cx-120*S, (top-150)*S+58*S, cx+120*S, (top+70)*S+58*S], 180, 360, fill=90)
    for part in (sl_l, sl_r, body):
        if part: sd.polygon([(x+14*S, y+18*S) for x, y in P(part)], fill=90)
    sh = sh.filter(ImageFilter.GaussianBlur(22*S//2))
    img.paste(Image.new("RGB", img.size, (120,125,135)), (0,0), sh)

    # sleeves slightly darker
    for part in (sl_l, sl_r):
        if part: d.polygon(P(part), fill=shade(color, 0.9))
    d.polygon(P(body), fill=color)

    # subtle vertical fold shading on body
    grad = Image.new("L", img.size, 0)
    gd = ImageDraw.Draw(grad)
    xs = [p[0] for p in P(body)]
    for i, x in enumerate(range(min(xs), max(xs))):
        t = (x - min(xs)) / max(1, max(xs) - min(xs))
        v = int(40 * (0.5 + 0.5*math.sin(t*math.pi*6)) * (1 if t < 0.5 else 0.8))
        gd.line([(x, 0), (x, H*S)], fill=v)
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).polygon(P(body), fill=255)
    fold = Image.composite(grad, Image.new("L", img.size, 0), mask)
    img.paste(Image.new("RGB", img.size, shade(color, 0.82)), (0, 0), fold)

    dark = shade(color, 0.62)
    light = shade(color, 1.25) if sum(color) < 600 else shade(color, 0.85)
    lw = 4*S

    if kind == "coat":
        # lapels and collar
        d.polygon(P([(-95,180),(-10,180),(0,300),(-120,420)]), fill=shade(color,0.8), outline=dark)
        d.polygon(P([(95,180),(10,180),(0,300),(120,420)]), fill=shade(color,0.8), outline=dark)
        d.line(P([(0,300),(0,905)]), fill=dark, width=lw)
        for y in (520, 640, 760):
            d.ellipse([cx-12*S, y*S-12*S, cx+12*S, y*S+12*S], fill=shade(color,0.5))
        # pockets
        d.line(P([(-170,640),(-70,655)]), fill=dark, width=lw+S)
        d.line(P([(170,640),(70,655)]), fill=dark, width=lw+S)
    elif kind == "crew":
        d.pieslice([cx-80*S, (top-45)*S, cx+80*S, (top+55)*S], 0, 180, fill=(244,245,247))
        d.arc([cx-92*S, (top-58)*S, cx+92*S, (top+68)*S], 5, 175, fill=shade(color,0.7), width=14*S)
        # rib hem
        for x in range(-195, 200, 14):
            d.line(P([(x,775),(x,818)]), fill=shade(color,0.85), width=2*S)
    elif kind == "shirt":
        d.polygon(P([(-70,220),(0,300),(70,220),(30,205),(-30,205)]), fill=(244,245,247))
        d.polygon(P([(-75,218),(-5,300),(-40,330),(-95,240)]), fill=shade(color,0.88), outline=dark)
        d.polygon(P([(75,218),(5,300),(40,330),(95,240)]), fill=shade(color,0.88), outline=dark)
        d.line(P([(0,300),(0,858)]), fill=dark, width=lw)
        for y in range(360, 850, 80):
            d.ellipse([cx-7*S, y*S-7*S, cx+7*S, y*S+7*S], fill=shade(color,0.6))
        d.rectangle([cx+60*S, 400*S, cx+140*S, 490*S], outline=dark, width=lw-S)
    elif kind == "hoodie":
        d.chord([cx-120*S, (top-150)*S+40*S, cx+120*S, (top+70)*S+40*S], 180, 360, fill=shade(color,0.85), outline=dark)
        d.pieslice([cx-75*S, (top-80)*S, cx+75*S, (top+60)*S], 0, 180, fill=shade(color,0.55))
        d.line(P([(-25,300),(-35,430)]), fill=light, width=7*S)
        d.line(P([(25,300),(35,430)]), fill=light, width=7*S)
        d.polygon(P([(-110,600),(110,600),(90,720),(-90,720)]), outline=dark, width=lw)
    elif kind == "cardigan":
        d.polygon(P([(-60,225),(0,330),(60,225)]), fill=(244,245,247))
        d.line(P([(-60,225),(0,330),(60,225)]), fill=shade(color,0.7), width=10*S)
        d.line(P([(0,330),(0,838)]), fill=dark, width=lw)
        for y in range(400, 820, 90):
            d.ellipse([cx-8*S, y*S-8*S, cx+8*S, y*S+8*S], fill=accent or shade(color,0.5))
        for x in range(-190, 195, 12):
            d.line(P([(x,790),(x,838)]), fill=shade(color,0.85), width=2*S)
    elif kind == "vest":
        # armholes
        for sgn in (-1, 1):
            d.pieslice([cx + sgn*175*S - 70*S, 215*S, cx + sgn*175*S + 70*S, 560*S], 0, 360, fill=(244,245,247))
        # redraw body edges cleanly: easier to cut armholes with background ellipses already done
        d.polygon(P([(-60,215),(0,300),(60,215)]), fill=(244,245,247))
        d.line(P([(0,300),(0,848)]), fill=dark, width=lw)
        for y in (520, 640, 760):
            d.line(P([(0,y),(0,y)]), fill=dark)
        for sgn in (-1, 1):
            for k in range(4):
                y = 330 + k*125
                d.line([(cx + sgn*20*S, y*S), (cx + sgn*150*S, (y+10)*S)], fill=shade(color,0.8), width=3*S)
        d.line(P([(-110,640),(-40,650)]), fill=dark, width=lw+S)
        d.line(P([(110,640),(40,650)]), fill=dark, width=lw+S)

    img = img.resize((W, H), Image.LANCZOS)
    img.save(f"public/garments/{name}.jpg", quality=88)
    return img

items = [
  ("harbour-trench-coat", "coat", (1, 31, 91), None),
  ("merino-crewneck", "crew", (153, 0, 0), None),
  ("white-t-shirt", "shirt", (236, 230, 216), None),
  ("sage-hoodie", "hoodie", (92, 84, 74), None),
  ("navy-check-shirt", "shirt", (150, 180, 210), None),
  ("rose-t-shirt", "vest", (85, 97, 70), None),
]
ims = [render(*it) for it in items]
th = [im.resize((300, 367)) for im in ims]
c = Image.new("RGB", (900, 734), "white")
for i, t in enumerate(th): c.paste(t, ((i % 3)*300, (i//3)*367))
c.save("/tmp/gp/garments.jpg")
