/**
 * Serializes the live SVG price/depth chart into a real PNG base64 string
 * so the multimodal Gemini chart analyst inspects the exact visual chart on screen.
 */
export async function captureSvgChartAsPngBase64(
  svgEl: SVGSVGElement | null
): Promise<string | null> {
  if (!svgEl) return null;

  try {
    const serializer = new XMLSerializer();
    let svgString = serializer.serializeToString(svgEl);
    if (!svgString.includes('xmlns="http://www.w3.org/2000/svg"')) {
      svgString = svgString.replace(
        '<svg',
        '<svg xmlns="http://www.w3.org/2000/svg"'
      );
    }

    const svgBlob = new Blob([svgString], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Chart image decode failed'));
        image.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 220;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#0B0F17';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const dataUrl = canvas.toDataURL('image/png');
      return dataUrl.replace(/^data:image\/png;base64,/, '');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}
