export interface CourseCitation {
  id: number;
  sourceId: string;
  revision: string;
  title: string;
  excerpt: string;
  unit: number;
  kind: 'page' | 'slide' | 'text';
  visual?: { text: string; uncertainties: string[] };
}

export interface CourseAnswer {
  answer: string;
  citations: CourseCitation[];
  indexed: number;
  unavailable: number;
  sourceIssues?: { sourceId: string; title: string; reason: string }[];
  warning?: string;
}

export interface CourseConcept {
  title: string;
  explanation: string;
  keyPoints: string[];
  citations: CourseCitation[];
}

export function citationLabel(citation: CourseCitation) {
  return citation.kind === 'page'
    ? `第 ${citation.unit} 页`
    : citation.kind === 'slide'
      ? `第 ${citation.unit} 张幻灯片`
      : `正文第 ${citation.unit} 段`;
}
