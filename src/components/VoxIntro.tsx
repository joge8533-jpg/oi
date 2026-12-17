import React, { useEffect, useRef, useState } from 'react';
import { getPerformancePrefs } from '../lib/performancePrefs';
import { useTema } from '../lib/tema';

const tirarCapa = () => document.getElementById('vox-cover')?.remove();

/** Abertura 3D: toca uma vez ao abrir o app ou ao pedir para rever. Pulada no boot em modo 2 núcleos. */
export const VoxIntro: React.FC = () => {
  const [ativa, setAtiva] = useState<boolean>(() => !getPerformancePrefs().lowCpuMode);
  const [runId, setRunId] = useState(1);
  const tema = useTema();
  const temaRef = useRef(tema);
  temaRef.current = tema;
  const caixa = useRef<HTMLDivElement>(null);
  const intro = useRef<{ dispose: () => void } | null>(null);

  useEffect(() => {
    if (!ativa) {
      tirarCapa();
    }
  }, [ativa]);

  useEffect(() => {
    const onReplay = () => {
      setAtiva(true);
      setRunId((n) => n + 1);
    };
    window.addEventListener('vox-replay-intro', onReplay);
    return () => window.removeEventListener('vox-replay-intro', onReplay);
  }, []);

  useEffect(() => {
    if (!ativa) return;
    let cancelado = false;
    const naoIniciou = window.setTimeout(() => {
      if (document.getElementById('vox-cover')) {
        tirarCapa();
        intro.current?.dispose();
        setAtiva(false);
      }
    }, 4500);
    const muitoLonga = window.setTimeout(() => {
      tirarCapa();
      intro.current?.dispose();
      setAtiva(false);
    }, 13000);

    (async () => {
      try {
        const [THREE, mod] = await Promise.all([import('three'), import('../lib/voxIntro.js')]);
        if (cancelado || !caixa.current) return tirarCapa();
        intro.current = mod.createVoxIntro(THREE, caixa.current, {
          title: 'Vox Studio',
          theme: temaRef.current,
          onFinish: () => {
            setAtiva(false);
          },
        });
        tirarCapa();
      } catch {
        tirarCapa();
        setAtiva(false);
      }
    })();

    return () => {
      cancelado = true;
      window.clearTimeout(naoIniciou);
      window.clearTimeout(muitoLonga);
      intro.current?.dispose();
      intro.current = null;
    };
  }, [ativa, runId]);

  return ativa ? <div ref={caixa} aria-hidden="true" /> : null;
};
