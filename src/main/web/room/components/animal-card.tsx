import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';

interface Reference {
  key: string;
  id: number;
  name: string;
  skill: string;
  effect?: string;
  brief: string;
  when?: string;
  rules?: string;
  note?: string;
}
interface Photo {
  id: number;
  src: string;
  position: string;
}
type Card = Reference & { photo?: Photo };
const Catalog = createContext<ReadonlyMap<string, Card>>(new Map());

/** Use the published catalog key, never a match on a translated name, image filename or numeric room role. */
export function RoomCatalog({ children }: { children: ComponentChildren }) {
  const [cards, setCards] = useState<ReadonlyMap<string, Card>>(() => new Map());
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/assets/animal-catalog.json', { signal: controller.signal, credentials: 'same-origin' });
        if (!response.ok) throw new Error('图鉴暂未加载');
        const data: { roles: Reference[]; photos: Photo[] } = await response.json();
        const photos = new Map(data.photos.map(p => [p.id, p]));
        setCards(new Map(data.roles.map(role => [role.key, { ...role, photo: photos.get(role.id) }])));
      } catch {
        if (!controller.signal.aborted) setProblem('图鉴暂未加载，仍可查看房间和登记。');
      }
    }
    void load();
    return () => controller.abort();
  }, []);
  return <Catalog.Provider value={cards}>
    {problem && <p role="status">{problem}</p>}
    {children}
  </Catalog.Provider>;
}

/** Look up an explicitly public room choice in the already loaded catalog; never manufacture a role from a key. */
export function useCatalogAnimal(animalKey: string | null) {
  const animals = useContext(Catalog);
  return animalKey === null ? undefined : animals.get(animalKey);
}

export function AnimalCard({ animalKey }: { animalKey: string | null }) {
  const card = useCatalogAnimal(animalKey);
  if (!animalKey) return <span>身份未公开</span>;
  if (!card) return <span>图鉴资料加载中</span>;
  return <details class="room-animal-card">
    <summary>
      {card.photo && <img src={'/' + card.photo.src} style={{ objectPosition: card.photo.position }} loading="lazy" alt="" />}
      <strong>{card.name}</strong>
    </summary>
    <div><b>{card.skill}</b><p>{card.brief}</p></div>
  </details>;
}
