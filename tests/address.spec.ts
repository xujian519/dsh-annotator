/** The `dsh-resource://file/…` grammar this plugin decodes. */
import { describe, expect, it } from 'vitest'
import { isAbsoluteFilePath, parseFileAddress } from '../src/shared/address'
import { figureMediaType, isFigurePath, isOfficePath, suffixOf } from '../src/shared/figure-kind'
import { annotationCandidates, legacyAnnotationPath, legacyPagePattern, sidecarPaths } from '../src/host/sidecar'
import { resolveSessionCwd } from '../src/host/session-cwd'

describe('file addresses', () => {
  it('reads a Session-relative address', () => {
    expect(parseFileAddress('dsh-resource://file/session/s1/figures/fig1.svg'))
      .toEqual({ scope: 'session', sessionId: 's1', path: 'figures/fig1.svg' })
  })

  it('reads an absolute path inside a Session address', () => {
    expect(parseFileAddress('dsh-resource://file/session/s1//tmp/a.svg'))
      .toEqual({ scope: 'session', sessionId: 's1', path: '/tmp/a.svg' })
  })

  it('restores the leading slash of an absolute-scope POSIX path', () => {
    expect(parseFileAddress('dsh-resource://file/absolute/tmp/a.png'))
      .toEqual({ scope: 'absolute', path: '/tmp/a.png' })
  })

  it('reads Windows drive and UNC absolute-scope paths', () => {
    expect(parseFileAddress('dsh-resource://file/absolute/C:/w/x.ts'))
      .toEqual({ scope: 'absolute', path: 'C:/w/x.ts' })
    expect(parseFileAddress('dsh-resource://file/absolute//server/share/x.ts'))
      .toEqual({ scope: 'absolute', path: '//server/share/x.ts' })
  })

  it('decodes percent escapes in the id and the path', () => {
    expect(parseFileAddress('dsh-resource://file/session/s%201/%E5%9B%BE1.svg'))
      .toEqual({ scope: 'session', sessionId: 's 1', path: '图1.svg' })
  })

  it('ignores query and fragment suffixes without consuming encoded filename characters', () => {
    expect(parseFileAddress('dsh-resource://file/session/s/dir/../a%3Fb%23c%25.txt?download=1#section'))
      .toEqual({ scope: 'session', sessionId: 's', path: 'dir/../a?b#c%.txt' })
    expect(parseFileAddress('dsh-resource://file/absolute/workspace/../a%3Fb%23c%25.txt#section'))
      .toEqual({ scope: 'absolute', path: '/workspace/../a?b#c%.txt' })
  })

  it('reads a non-local host query and ignores other parameters and fragments', () => {
    expect(parseFileAddress('dsh-resource://file/session/s/a.txt?host=remote%201'))
      .toEqual({ scope: 'session', sessionId: 's', path: 'a.txt', hostId: 'remote 1' })
    expect(parseFileAddress('dsh-resource://file/session/s/a.txt?download=1&host=worker#frag'))
      .toEqual({ scope: 'session', sessionId: 's', path: 'a.txt', hostId: 'worker' })
    expect(parseFileAddress('dsh-resource://file/session/s/a.txt?host=#frag'))
      .toEqual({ scope: 'session', sessionId: 's', path: 'a.txt' })
    expect(parseFileAddress('dsh-resource://file/session/s/a.txt#section?host=x'))
      .toEqual({ scope: 'session', sessionId: 's', path: 'a.txt' })
  })

  it('reads the empty path of a Session root address', () => {
    expect(parseFileAddress('dsh-resource://file/session/s/'))
      .toEqual({ scope: 'session', sessionId: 's', path: '' })
  })

  it('rejects everything else, including malformed escapes', () => {
    for (const value of [
      'https://example.com/a.svg',
      'dsh-resource://file/',
      'dsh-resource://file/session',
      'dsh-resource://file/session/',
      'dsh-resource://file/session//a.svg',
      'dsh-resource://file/session/s',
      'dsh-resource://file/absolute',
      'dsh-resource://file/absolute/',
      'dsh-resource://file/absolute//',
      'dsh-resource://file/shared/s/a.svg',
      'dsh-resource://file/session/s1/a%ZZ.svg',
      'dsh-resource://file/session/%ZZ/fig.svg',
      'dsh-resource://file/session/s1/a.svg?host=%E0%A4%A',
      'dsh-resource://file/absolute/a%ZZ.svg',
    ]) {
      expect(parseFileAddress(value)).toBeUndefined()
    }
  })
  it('tells absolute POSIX and Windows paths from relative ones', () => {
    for (const value of ['/w/a.docx', 'C:\\w\\a.docx', 'C:/w/a.docx', '\\\\server\\share\\a.docx']) {
      expect(isAbsoluteFilePath(value)).toBe(true)
    }
    for (const value of ['figures/a.docx', 'a.docx', 'C:a.docx', '']) {
      expect(isAbsoluteFilePath(value)).toBe(false)
    }
  })
})

describe('document suffixes', () => {
  it('recognizes the renderable suffixes', () => {
    expect(isFigurePath('/a/b/FIG1.SVG')).toBe(true)
    expect(isFigurePath('图1.png')).toBe(true)
    expect(isFigurePath('/a/b/report.pdf')).toBe(true)
    expect(isFigurePath('/a/b/report.html')).toBe(true)
    expect(isFigurePath('/a/b/report.HTM')).toBe(true)
    expect(isFigurePath('/a/b/plan.docx')).toBe(true)
    expect(isFigurePath('/a/b/deck.PPTX')).toBe(true)
    expect(isFigurePath('/a/b/budget.xlsx')).toBe(false)
    expect(isFigurePath('/a/b/notes.md')).toBe(false)
    expect(isOfficePath('/a/b/plan.doc')).toBe(true)
    expect(isOfficePath('/a/b/deck.pptx')).toBe(true)
    expect(isOfficePath('/a/b/report.pdf')).toBe(false)
    expect(isFigurePath('/a/b/noextension')).toBe(false)
    expect(suffixOf('/a/b/.hidden')).toBe('')
  })

  it('maps suffixes to media types', () => {
    expect(figureMediaType('a.svg')).toBe('image/svg+xml')
    expect(figureMediaType('a.png')).toBe('image/png')
    expect(figureMediaType('a.jpg')).toBe('image/jpeg')
    expect(figureMediaType('a.JPEG')).toBe('image/jpeg')
    expect(figureMediaType('a.webp')).toBe('image/webp')
    expect(figureMediaType('a.bmp')).toBe('image/bmp')
    expect(figureMediaType('a.gif')).toBe('image/gif')
    expect(figureMediaType('a.ico')).toBe('image/x-icon')
    expect(figureMediaType('a.pdf')).toBe('application/pdf')
    expect(figureMediaType('a.html')).toBe('text/html')
    expect(figureMediaType('a.htm')).toBe('text/html')
    expect(figureMediaType('a.doc')).toBe('application/msword')
    expect(figureMediaType('a.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(figureMediaType('a.ppt')).toBe('application/vnd.ms-powerpoint')
    expect(figureMediaType('a.pptx')).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation')
    expect(figureMediaType('a.txt')).toBeUndefined()
  })

  it('reads the suffix of a Windows-separated path too', () => {
    expect(suffixOf('C:\\w\\figures\\fig1.PNG')).toBe('png')
    expect(isFigurePath('C:\\w\\figures\\fig1.PNG')).toBe(true)
  })
})

describe('sidecar paths', () => {
  it('derives both sibling files from the figure name, extension included', () => {
    expect(sidecarPaths('/w/figures/fig1.svg')).toEqual({
      annotation: '/w/figures/fig1.svg.annot.json',
      review: '/w/figures/fig1.svg.annotated.png',
    })
  })

  it('keeps dotted names intact', () => {
    expect(sidecarPaths('/w/图 1.a.svg').annotation).toBe('/w/图 1.a.svg.annot.json')
  })

  it('reviews a paged document as a document, and one surface as a picture', () => {
    expect(sidecarPaths('/w/figures/report.pdf')).toEqual({
      annotation: '/w/figures/report.pdf.annot.json',
      review: '/w/figures/report.pdf.annotated.pdf',
    })
    expect(sidecarPaths('/w/figures/REPORT.PDF').review).toBe('/w/figures/REPORT.PDF.annotated.pdf')
    expect(sidecarPaths('/w/figures/plan.docx')).toEqual({
      annotation: '/w/figures/plan.docx.annot.json',
      review: '/w/figures/plan.docx.annotated.pdf',
    })
  })

  it('still names the marks file earlier versions derived from the base name', () => {
    expect(legacyAnnotationPath('/w/figures/fig1.svg')).toBe('/w/figures/fig1.annot.json')
    expect(legacyAnnotationPath('/w/figures/report.pdf')).toBe('/w/figures/report.annot.json')
  })

  it('offers the legacy name only as a fallback, and deduplicates a name without extension', () => {
    expect(annotationCandidates('/w/figures/fig1.svg')).toEqual([
      '/w/figures/fig1.svg.annot.json',
      '/w/figures/fig1.annot.json',
    ])
    expect(annotationCandidates('/w/Makefile')).toEqual(['/w/Makefile.annot.json'])
  })

  it('recognizes the one-page-per-file sidecars an earlier version wrote, in both spellings', () => {
    const pattern = legacyPagePattern('/w/figures/report.pdf')
    expect(pattern.exec('report.pdf.p3.annot.json')?.[1]).toBe('3')
    expect(pattern.exec('report.p12.annot.json')?.[1]).toBe('12')
    expect(pattern.exec('report.pdf.annot.json')).toBeNull()
    expect(pattern.exec('other.pdf.p3.annot.json')).toBeNull()
    expect(pattern.exec('report.pdf.pX.annot.json')).toBeNull()
    // A name without a suffix has one spelling, not two.
    expect(legacyPagePattern('/w/Makefile').exec('Makefile.p2.annot.json')?.[1]).toBe('2')
  })
})

describe('session directory resolution', () => {
  it('prefers the live agent header', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => ({ session: { header: { cwd: '/live' } } }) },
      sessionPersistence: { stat: async () => ({ header: { cwd: '/stored' } }) },
      workspaceRegistry: { list: () => [{ path: '/ws', sessionIds: ['s1'] }] },
    })
    expect(cwd).toBe('/live')
  })

  it('reads a live session that carries its directory flat instead of in a header', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => ({ session: { cwd: '/flat' } }) },
    })
    expect(cwd).toBe('/flat')
  })

  it('reads a live session that has no directory at all as nothing', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => ({ session: {} }) },
    })
    expect(cwd).toBeUndefined()
  })

  it('falls back to the stored header when no agent is live', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => undefined },
      sessionPersistence: { stat: async () => ({ header: { cwd: '/stored' } }) },
      workspaceRegistry: { list: () => [{ path: '/ws', sessionIds: ['s1'] }] },
    })
    expect(cwd).toBe('/stored')
  })

  it('falls back to the workspace that lists the session', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => undefined },
      sessionPersistence: { stat: async () => undefined },
      workspaceRegistry: { list: () => [{ path: '/other', sessionIds: ['s2'] }, { path: '/ws', sessionIds: ['s1'] }] },
    })
    expect(cwd).toBe('/ws')
  })

  it('answers undefined when the persistence read fails and nothing else knows it', async () => {
    const cwd = await resolveSessionCwd('s1', {
      agents: { get: () => undefined },
      sessionPersistence: { stat: async () => { throw new Error('backend down') } },
    })
    expect(cwd).toBeUndefined()
  })
})
