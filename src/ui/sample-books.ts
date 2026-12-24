export interface SampleBookSeed {
  title: string;
  author: string;
  filePath: string;
  format: 'pdf';
  pageCount: number;
  aspect: number;
  spineColor: string;
  coverData: string | null;
}

export const SAMPLE_BOOKS: SampleBookSeed[] = [
  {
    title: 'The Architecture of Quiet Spaces',
    author: 'Clara Lindholm',
    filePath: 'sample://architecture-of-quiet-spaces.pdf',
    format: 'pdf',
    pageCount: 312,
    aspect: 0.7,
    spineColor: '#2f4a3c',
    coverData: null,
  },
  {
    title: 'Letters from an Island Observatory',
    author: 'Henrik Solberg',
    filePath: 'sample://letters-from-an-island-observatory.pdf',
    format: 'pdf',
    pageCount: 148,
    aspect: 0.66,
    spineColor: '#2f3e56',
    coverData: null,
  },
  {
    title: 'A History of Celestial Cartography',
    author: 'Dr. Nadia Al-Mansoor',
    filePath: 'sample://history-of-celestial-cartography.pdf',
    format: 'pdf',
    pageCount: 684,
    aspect: 0.76,
    spineColor: '#6b2737',
    coverData: null,
  },
  {
    title: 'The Craft of Japanese Joinery',
    author: 'Kenji Takahashi',
    filePath: 'sample://craft-of-japanese-joinery.pdf',
    format: 'pdf',
    pageCount: 240,
    aspect: 0.74,
    spineColor: '#8c4a2f',
    coverData: null,
  },
  {
    title: 'Notes on Typography & Paper',
    author: 'Elena Marchetti',
    filePath: 'sample://notes-on-typography-and-paper.pdf',
    format: 'pdf',
    pageCount: 196,
    aspect: 0.68,
    spineColor: '#46394b',
    coverData: null,
  },
  {
    title: 'Botanical Studies of the Mediterranean',
    author: 'Prof. Mateo Delgado',
    filePath: 'sample://botanical-studies-mediterranean.pdf',
    format: 'pdf',
    pageCount: 520,
    aspect: 0.75,
    spineColor: '#4f5d38',
    coverData: null,
  },
  {
    title: 'On the Nature of Time and Memory',
    author: 'Julian Vance',
    filePath: 'sample://nature-of-time-and-memory.pdf',
    format: 'pdf',
    pageCount: 418,
    aspect: 0.67,
    spineColor: '#4f3829',
    coverData: null,
  },
];
