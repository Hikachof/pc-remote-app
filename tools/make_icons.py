"""PWA 用の電源マークを、拡大して描いてから縮める。"""

from pathlib import Path

from PIL import Image, ImageDraw


def make_icon(size):
    canvas = 1024
    image = Image.new("RGB", (canvas, canvas), "#10141e")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((105, 105, 919, 919), 204, fill="#222e44", outline="#697d9d", width=14)
    draw.rounded_rectangle((143, 143, 881, 881), 171, outline="#384765", width=3)
    ink = "#e4edff"
    draw.arc((301, 337, 723, 759), -47, 227, fill=ink, width=57)
    # 円弧の先を丸くすると、小さなホーム画面でも輪が欠けた電源の印に見える。
    draw.ellipse((609, 386, 665, 442), fill=ink)
    draw.ellipse((359, 386, 415, 442), fill=ink)
    draw.rounded_rectangle((484, 267, 540, 503), 28, fill=ink)
    return image.resize((size, size), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    icons = Path(__file__).resolve().parent.parent / "icons"
    icons.mkdir(exist_ok=True)
    for size in (180, 192, 512):
        make_icon(size).save(icons / f"icon-{size}.png", optimize=True)
