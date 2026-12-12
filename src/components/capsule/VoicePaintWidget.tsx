import React, { useRef, useState, useEffect } from 'react';
import { Paintbrush, Trash2, Download } from 'lucide-react';

export const VoicePaintWidget: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [color, setColor] = useState('#07514C');
  const [promptInput, setPromptInput] = useState('');

  const drawShape = (raw: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cmd = raw.toLowerCase();

    if (cmd.includes('clear')) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;

    if (cmd.includes('boat')) {
      // Hull
      ctx.beginPath();
      ctx.moveTo(cx - 70, cy + 20);
      ctx.lineTo(cx + 70, cy + 20);
      ctx.lineTo(cx + 45, cy + 55);
      ctx.lineTo(cx - 45, cy + 55);
      ctx.closePath();
      ctx.stroke();
      // Mast
      ctx.beginPath();
      ctx.moveTo(cx, cy + 20);
      ctx.lineTo(cx, cy - 55);
      ctx.stroke();
      // Sail
      ctx.beginPath();
      ctx.moveTo(cx, cy - 50);
      ctx.lineTo(cx + 50, cy + 10);
      ctx.lineTo(cx, cy + 10);
      ctx.closePath();
      ctx.stroke();
    } else if (cmd.includes('house')) {
      ctx.strokeRect(cx - 45, cy - 10, 90, 65);
      ctx.beginPath();
      ctx.moveTo(cx - 55, cy - 10);
      ctx.lineTo(cx, cy - 60);
      ctx.lineTo(cx + 55, cy - 10);
      ctx.closePath();
      ctx.stroke();
      ctx.strokeRect(cx - 12, cy + 20, 24, 35);
    } else if (cmd.includes('sun')) {
      ctx.beginPath();
      ctx.arc(cx, cy, 30, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 38, cy + Math.sin(a) * 38);
        ctx.lineTo(cx + Math.cos(a) * 54, cy + Math.sin(a) * 54);
        ctx.stroke();
      }
    } else if (cmd.includes('tree')) {
      ctx.strokeRect(cx - 10, cy + 10, 20, 45);
      ctx.beginPath();
      ctx.arc(cx, cy - 15, 35, 0, Math.PI * 2);
      ctx.stroke();
    } else if (cmd.includes('circle')) {
      ctx.beginPath();
      ctx.arc(cx, cy, 45, 0, Math.PI * 2);
      ctx.stroke();
    } else if (cmd.includes('square') || cmd.includes('box')) {
      ctx.strokeRect(cx - 45, cy - 45, 90, 90);
    }
  };

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ command: string }>).detail;
      if (detail?.command) drawShape(detail.command);
    };
    window.addEventListener('voxquest-draw-cmd', handler);
    return () => window.removeEventListener('voxquest-draw-cmd', handler);
  }, [color]);

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  return (
    <div className="arcade-panel p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Paintbrush className="w-4 h-4 text-darkTeal dark:text-amber" />
          <span className="text-xs font-extrabold text-charcoal dark:text-cream">Voice Paint Canvas</span>
        </div>
        <div className="flex items-center gap-1.5">
          {['#07514C', '#D96B43', '#DDA44D', '#212121'].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className={`w-4 h-4 rounded-full border cursor-pointer ${color === c ? 'ring-2 ring-darkTeal' : 'border-charcoal/20'}`}
              style={{ backgroundColor: c }}
              aria-label={`Color ${c}`}
            />
          ))}
          <button
            type="button"
            onClick={() => drawShape('clear')}
            className="p-1 rounded-lg hover:bg-stone-100 dark:hover:bg-darkTealElevated text-charcoal/60 cursor-pointer"
            title="Clear canvas"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const url = canvasRef.current?.toDataURL('image/png');
              if (!url) return;
              const a = document.createElement('a');
              a.href = url;
              a.download = 'voxquest-sketch.png';
              a.click();
            }}
            className="p-1 rounded-lg hover:bg-stone-100 dark:hover:bg-darkTealElevated text-charcoal/60 cursor-pointer"
            title="Export PNG"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={480}
        height={180}
        onMouseDown={(e) => {
          const ctx = canvasRef.current?.getContext('2d');
          if (!ctx) return;
          const p = getPos(e);
          ctx.strokeStyle = color;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          setIsDrawing(true);
        }}
        onMouseMove={(e) => {
          if (!isDrawing) return;
          const ctx = canvasRef.current?.getContext('2d');
          if (!ctx) return;
          const p = getPos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onMouseUp={() => setIsDrawing(false)}
        onMouseLeave={() => setIsDrawing(false)}
        className="w-full h-[160px] rounded-xl border border-charcoal/15 dark:border-darkTealBorder bg-white cursor-crosshair"
      />

      <div className="flex gap-2">
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && promptInput.trim()) {
              drawShape(promptInput);
              setPromptInput('');
            }
          }}
          placeholder='Try "draw boat", "draw house", "draw sun", "draw tree"...'
          className="flex-1 px-3 py-1.5 rounded-xl border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated text-xs font-mono text-charcoal dark:text-cream focus:outline-none"
        />
        <button
          type="button"
          onClick={() => {
            if (!promptInput.trim()) return;
            drawShape(promptInput);
            setPromptInput('');
          }}
          className="px-3 py-1.5 rounded-xl bg-darkTeal text-white text-xs font-mono font-bold cursor-pointer"
        >
          Draw
        </button>
      </div>
    </div>
  );
};

