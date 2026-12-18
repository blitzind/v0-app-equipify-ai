/**
 * Visible page metadata extraction for injected scripts.
 * Visible DOM / public metadata only — no hidden LinkedIn scraping or private endpoints.
 */
console.log("[EQUIP:OPS Sales] page-metadata start")

function trimOrNull(value) {
  const trimmed = typeof value === "string" ? value.trim() : ""
  return trimmed ? trimmed : null
}

function normalizeVisibleText(value) {
  const raw = trimOrNull(value)
  if (!raw) return null
  if (/\s/.test(raw)) return trimOrNull(raw.replace(/\s+/g, " "))
  return trimOrNull(raw.replace(/([a-z])([A-Z])/g, "$1 $2"))
}

function cleanLinkedInProfileName(value) {
  const raw = normalizeVisibleText(value)
  if (!raw) return null
  return trimOrNull(
    raw
      .replace(/\s*[·•]\s*\d+(?:st|nd|rd|th)?\+?.*$/i, "")
      .replace(/\s*[·•]\s*\d+\+?\s*$/i, "")
      .trim(),
  )
}

function parseLinkedInHeadline(headline) {
  const normalized = normalizeVisibleText(headline)
  if (!normalized) return { title: null, company: null }

  const atMatch = normalized.match(/^(.+?)\s+at\s+(.+?)(?:\s*[|·].*)?$/i)
  if (atMatch) {
    return {
      title: trimOrNull(atMatch[1]),
      company: trimOrNull(atMatch[2]?.replace(/\s*[|·]\s*(Full-time|Part-time|Self-employed|Contract|Freelance|Internship).*$/i, "")),
    }
  }

  const withoutEmployment = normalized.replace(
    /\s*[|·]\s*(Full-time|Part-time|Self-employed|Contract|Freelance|Internship).*$/i,
    "",
  )
  return { title: trimOrNull(withoutEmployment), company: null }
}

function inferLinkedInProfileNameFromTitle(title) {
  const raw = trimOrNull(title)
  if (!raw) return null
  const withoutLinkedIn = raw.replace(/\s*[|\-–—]\s*LinkedIn\s*$/i, "").trim()
  if (!withoutLinkedIn) return null
  const firstSegment = withoutLinkedIn.split(/\s*[|\-–—]\s*/)[0]?.trim()
  if (!firstSegment) return null
  const namePart = firstSegment.split(/\s+-\s+/)[0]?.trim()
  return cleanLinkedInProfileName(namePart ?? firstSegment)
}

function detectSourcePlatform(url) {
  const raw = trimOrNull(url)
  if (!raw) return "other"
  try {
    if (new URL(raw).hostname.toLowerCase().includes("linkedin.com")) return "linkedin"
  } catch {
    // ignore
  }
  return "website"
}

function detectLinkedInPageKind(url) {
  const raw = trimOrNull(url)
  if (!raw) return null
  if (/\/company\//i.test(raw)) return "company"
  if (/\/in\//i.test(raw)) return "profile"
  return null
}

function cleanPageUrl(url) {
  const raw = trimOrNull(url)
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    parsed.hash = ""
    return parsed.toString()
  } catch {
    return raw
  }
}

function readMetaContent(doc, selectors) {
  for (const selector of selectors) {
    const el = doc.querySelector(selector)
    const content = el?.getAttribute("content")?.trim()
    if (content) return content
  }
  return null
}

function readCanonicalUrl(doc) {
  const href = doc.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim()
  if (!href) return null
  try {
    return new URL(href, doc.baseURI).toString()
  } catch {
    return href
  }
}

const PROFILE_EXTRACTION_FORBIDDEN_SELECTORS = [
  "#activity",
  "[data-view-name='profile-activity']",
  "[data-view-name='feed-full-update']",
  "[data-view-name='feed-commentary']",
  ".feed-shared-update-v2",
  ".feed-shared-actor",
  ".feed-shared-update",
  ".update-components-actor",
  ".comments-comments-list",
  ".scaffold-layout__aside",
  "aside.scaffold-layout__aside",
  ".scaffold-layout__aside",
  ".right-rail",
  ".discovery-entity-type-card",
  "[data-view-name='people-you-may-know']",
  "[data-view-name='profile-component-discovery']",
  "#about",
  "[data-view-name='profile-about']",
  "#education",
  "[data-view-name='profile-card-education']",
]

function isInsideForbiddenProfileRegion(el) {
  if (!el || !(el instanceof Element)) return true
  let node = el
  while (node && node !== document.documentElement) {
    if (!(node instanceof Element)) break
    for (const selector of PROFILE_EXTRACTION_FORBIDDEN_SELECTORS) {
      if (node.matches?.(selector)) return true
    }
    node = node.parentElement
  }
  return false
}

function queryTextInContainer(container, selectors) {
  if (!container) return null
  for (const selector of selectors) {
    for (const el of container.querySelectorAll(selector)) {
      if (isInsideForbiddenProfileRegion(el)) continue
      const text = trimOrNull(el.textContent)
      if (text) return text
    }
  }
  return null
}

function describeElementForAudit(el) {
  if (!el || !(el instanceof Element)) return null
  const parts = [el.tagName.toLowerCase()]
  if (el.id) parts.push(`#${el.id}`)
  const viewName = el.getAttribute("data-view-name")
  if (viewName) parts.push(`[data-view-name="${viewName}"]`)
  const classes = [...(el.classList ?? [])].slice(0, 3)
  if (classes.length) parts.push(`.${classes.join(".")}`)
  return parts.join("")
}

function describeElementChain(el, maxDepth = 8) {
  const chain = []
  let node = el
  for (let depth = 0; depth < maxDepth && node instanceof Element; depth += 1) {
    chain.push(describeElementForAudit(node))
    node = node.parentElement
  }
  return chain
}

function elementHeadingText(el) {
  if (!el) return null
  const direct = [...el.childNodes]
    .filter((node) => node.nodeType === 3)
    .map((node) => trimOrNull(node.textContent))
    .filter(Boolean)
    .join(" ")
  if (direct) return trimOrNull(direct)
  const text = trimOrNull(el.textContent)
  if (!text || text.length > 60) return null
  return text
}

function findExactHeadingLeaf(doc, headingText) {
  const target = headingText.trim().toLowerCase()
  for (const el of doc.querySelectorAll("h1, h2, h3, h4, h5, h6, span, p, button, a")) {
    if (isInsideForbiddenProfileRegion(el)) continue
    if (el.closest("aside, #activity, .feed-shared-update-v2")) continue
    const aria = trimOrNull(el.getAttribute("aria-label"))
    const label = elementHeadingText(el) ?? aria
    if (label?.toLowerCase() !== target) continue
    return el
  }
  return null
}

function findSectionHeadingElement(doc, headingText) {
  const exact = findExactHeadingLeaf(doc, headingText)
  if (exact) return exact

  const target = headingText.trim().toLowerCase()
  for (const el of doc.querySelectorAll("h1, h2, h3, h4, span, div, p, button")) {
    if (isInsideForbiddenProfileRegion(el)) continue
    if (el.closest("aside, #activity, .feed-shared-update-v2")) continue
    const label = elementHeadingText(el)
    if (!label || label.toLowerCase() !== target) continue
    return el
  }
  return null
}

function isExperienceContainerValid(container) {
  if (!container || isInsideForbiddenProfileRegion(container)) return false
  return (
    Boolean(container.querySelector('li, [role="listitem"], a[href*="/company/"]')) ||
    (/\bpresent\b/i.test(container.textContent ?? "") &&
      /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})/i.test(container.textContent ?? ""))
  )
}

function findMeaningfulSectionContainer(headingEl) {
  if (!headingEl) return null
  let node = headingEl.parentElement
  for (let depth = 0; depth < 10 && node; depth += 1) {
    if (isInsideForbiddenProfileRegion(node)) break
    const tag = node.tagName?.toLowerCase()
    const hasRows =
      Boolean(node.querySelector('li, [role="listitem"], a[href*="/company/"]')) ||
      (/\bpresent\b/i.test(node.textContent ?? "") &&
        /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})/i.test(node.textContent ?? ""))
    if (hasRows && ["section", "article", "div", "main"].includes(tag ?? "")) return node
    node = node.parentElement
  }
  return headingEl.closest("section, div, article") ?? headingEl.parentElement
}

function findProfileNameNode(doc) {
  const candidates = []
  for (const h1 of doc.querySelectorAll("main h1, [role='main'] h1, h1")) {
    if (isInsideForbiddenProfileRegion(h1)) continue
    if (h1.closest("aside, #activity, .feed-shared-update-v2")) continue
    const text = cleanLinkedInProfileName(h1.textContent)
    if (!text || text.length > 80) continue
    candidates.push({ el: h1, inMain: Boolean(h1.closest("main, [role='main']")) })
  }
  const inMain = candidates.find((entry) => entry.inMain)
  return inMain?.el ?? candidates[0]?.el ?? null
}

function findHeadlineNearName(nameNode, personName) {
  if (!nameNode) return null
  let sibling = nameNode.nextElementSibling
  for (let depth = 0; depth < 6 && sibling; depth += 1) {
    const text = normalizeVisibleText(sibling.textContent)
    if (text && isValidHeadlineCandidate(text, personName)) return sibling
    sibling = sibling.nextElementSibling
  }

  const parent = nameNode.parentElement
  if (!parent) return null
  for (const el of parent.querySelectorAll("div, span, p")) {
    if (el === nameNode || el.contains(nameNode)) continue
    if (isInsideForbiddenProfileRegion(el)) continue
    const text = normalizeVisibleText(el.textContent)
    if (!text || text.length > 400) continue
    if (!isValidHeadlineCandidate(text, personName)) continue
    return el
  }
  return null
}

function findLocationNearName(nameNode, container) {
  const scopes = [container, nameNode?.parentElement, nameNode?.closest("main, [role='main'], div")].filter(Boolean)
  for (const scope of scopes) {
    for (const node of scope.querySelectorAll("span, div, p")) {
      if (isInsideForbiddenProfileRegion(node)) continue
      if (node.contains(nameNode) && node !== nameNode.parentElement) continue
      const text = trimOrNull(node.textContent)
      if (!text || text.length > 120) continue
      if (!/,/.test(text)) continue
      if (/\d[\d,]*\+?\s+(connections|followers)/i.test(text)) continue
      if (/contact info|message|follow|connect/i.test(text)) continue
      return text
    }
  }
  return null
}

function scoreTopCardCandidate(container, nameNode) {
  if (!container?.contains?.(nameNode)) return 0
  let score = 0
  if (container.querySelector("img")) score += 1
  if (findHeadlineNearName(nameNode)) score += 1
  if (extractProfileLocation(container) || findLocationNearName(nameNode, container)) score += 1
  if (container.querySelector('a[href*="/company/"], a[href*="/school/"]')) score += 1
  const textLen = (container.textContent ?? "").length
  if (textLen > 8000) score -= 2
  if (textLen > 15000) score -= 3
  return score
}

function findProfileTopCardLegacy(doc) {
  const candidates = [
    ...doc.querySelectorAll("main section.artdeco-card"),
    ...doc.querySelectorAll("[data-view-name='profile-card']"),
  ]
  for (const section of candidates) {
    if (isInsideForbiddenProfileRegion(section)) continue
    if (section.closest("#activity, #education, #about, aside")) continue
    if (!section.querySelector("h1.text-heading-xlarge, h1.break-words, h1")) continue
    return section
  }
  return null
}

function discoverProfileTopCard(doc) {
  const nameNode = findProfileNameNode(doc)
  if (!nameNode) return { topCard: null, nameNode: null }

  let node = nameNode
  let best = null
  let bestScore = 0
  for (let depth = 0; depth < 15 && node; depth += 1) {
    if (node === doc.body || node === doc.documentElement) break
    if (isInsideForbiddenProfileRegion(node)) {
      node = node.parentElement
      continue
    }
    const score = scoreTopCardCandidate(node, nameNode)
    if (score > bestScore) {
      bestScore = score
      best = node
    }
    node = node.parentElement
  }

  const topCard =
    bestScore >= 2
      ? best
      : nameNode.closest("main > div, main > section, [role='main'] > div, [role='main'] > section") ??
        nameNode.parentElement ??
        nameNode

  return { topCard, nameNode }
}

function findProfileTopCard(doc) {
  return discoverProfileHeroBinding(doc).topCard
}

function findExperienceSectionLegacy(doc) {
  const section =
    doc.querySelector("#experience")?.closest("section") ??
    doc.querySelector('[data-view-name="profile-card-experience"]')
  if (!section || isInsideForbiddenProfileRegion(section)) return null
  return section
}

function findExperienceSection(doc) {
  const legacy = findExperienceSectionLegacy(doc)
  if (legacy && isExperienceContainerValid(legacy)) return legacy

  const experienceId = doc.querySelector("#experience")
  if (experienceId && !isInsideForbiddenProfileRegion(experienceId)) {
    const container =
      experienceId.closest("section, article, div") ??
      findMeaningfulSectionContainer(experienceId) ??
      experienceId.parentElement
    if (container && isExperienceContainerValid(container)) return container
  }

  const heading = findSectionHeadingElement(doc, "Experience")
  if (heading) {
    const container = findMeaningfulSectionContainer(heading)
    if (container && isExperienceContainerValid(container)) return container
  }

  return null
}

function findProfileHeroContainer(nameNode, topCard) {
  const roots = [nameNode, topCard, nameNode?.parentElement].filter(Boolean)
  for (const root of roots) {
    let node = root instanceof Element ? root : null
    for (let depth = 0; depth < 14 && node; depth += 1) {
      if (isInsideForbiddenProfileRegion(node)) {
        node = node.parentElement
        continue
      }
      if (nameNode && node.contains(nameNode) && node.querySelector("img")) return node
      node = node.parentElement
    }
  }
  return topCard ?? nameNode?.closest("div, section, main") ?? null
}

function isBindingNodeVisible(el) {
  if (!(el instanceof HTMLElement)) return false
  if (typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(el)
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false
    }
  }
  if (typeof el.getBoundingClientRect === "function") {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return true
  }
  return true
}

function resolveMainProfileArea(doc) {
  return doc.querySelector("main") ?? doc.querySelector("[role='main']") ?? null
}

function collectHeroContainerCandidates(doc) {
  const main = resolveMainProfileArea(doc)
  if (!main) return []

  const seen = new Set()
  const candidates = []
  const seeds = main.querySelectorAll("img, a, span, p, div, h1, h2, section, article")

  for (const seed of seeds) {
    if (!isBindingNodeVisible(seed)) continue
    if (isInsideForbiddenProfileRegion(seed)) continue
    if (seed.closest("aside, #activity, .feed-shared-update-v2, #education, #about")) continue

    let node = seed
    for (let depth = 0; depth < 10 && node; depth += 1) {
      if (!main.contains(node)) break
      if (isInsideForbiddenProfileRegion(node)) {
        node = node.parentElement
        continue
      }
      const tag = node.tagName?.toLowerCase()
      if (["div", "section", "article", "main"].includes(tag ?? "") && !seen.has(node)) {
        seen.add(node)
        candidates.push(node)
      }
      if (node === main) break
      node = node.parentElement
    }
  }

  if (main && !seen.has(main)) candidates.push(main)

  return candidates
}

function findPersonNameInContainer(container, expectedName) {
  if (!container) return { node: null, text: null, matched: false }

  const nameSelectors = "h1, h2, span, div, p, a"
  if (expectedName) {
    for (const el of container.querySelectorAll(nameSelectors)) {
      if (!isBindingNodeVisible(el)) continue
      const name = cleanLinkedInProfileName(el.textContent)
      if (!name || name.length > 80) continue
      if (normalizeComparisonName(name) === normalizeComparisonName(expectedName)) {
        return { node: el, text: name, matched: true }
      }
    }

    const parts = expectedName.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      for (const el of container.querySelectorAll(nameSelectors)) {
        if (!isBindingNodeVisible(el)) continue
        const raw = trimOrNull(el.textContent)?.replace(/\s+/g, " ")
        if (!raw || raw.length > 80) continue
        const lower = raw.toLowerCase()
        if (parts.every((part) => lower.includes(part.toLowerCase()))) {
          const name = cleanLinkedInProfileName(raw)
          if (name) return { node: el, text: name, matched: true }
        }
      }
    }
  }

  for (const el of container.querySelectorAll("h1, h2")) {
    if (!isBindingNodeVisible(el)) continue
    const name = cleanLinkedInProfileName(el.textContent)
    if (name && name.length >= 3 && name.length <= 80) {
      return { node: el, text: name, matched: false }
    }
  }

  for (const el of container.querySelectorAll("span, div, p")) {
    if (!isBindingNodeVisible(el)) continue
    const name = cleanLinkedInProfileName(el.textContent)
    if (!name || name.length < 6 || name.length > 80) continue
    if (name.split(/\s+/).length < 2 || name.split(/\s+/).length > 6) continue
    if (/contact info|message|follow|connect|\d+\+?\s+connections/i.test(name)) continue
    return { node: el, text: name, matched: false }
  }

  return { node: null, text: null, matched: false }
}

function findHeadlineTextInHeroContainer(container, personName, nameNode) {
  const resolved = resolveProfileHeadlineSelection(container, personName, nameNode, { logAudit: false })
  return sanitizeHeadlineBindingText(resolved.headline, personName)
}

function findLocationTextInHeroContainer(container, personName) {
  if (!container) return null
  const fromSelectors = extractProfileLocation(container)
  if (fromSelectors) return fromSelectors

  for (const el of container.querySelectorAll("span, div, p")) {
    if (!isBindingNodeVisible(el)) continue
    const text = trimOrNull(el.textContent)
    if (!text || text.length > 120 || text.length < 6) continue
    if (!/,/.test(text)) continue
    if (personName && text.includes(personName)) continue
    if (/\d[\d,]*\+?\s+(connections|followers)/i.test(text)) continue
    if (/contact info|message|follow|connect/i.test(text)) continue
    return text
  }
  return null
}

function logHeroCompanySignals(payload) {
  console.log("[EQUIP:OPS Sales:hero-company-signals]", payload)
}

function logHeroCompanyCandidates(payload) {
  console.log("[EQUIP:OPS Sales:hero-company-candidates]", payload)
}

function logCompanyFinalSelection(payload) {
  console.log("[EQUIP:OPS Sales:company-final-selection]", payload)
}

function logHeadlineExtraction(payload) {
  console.log("[EQUIP:OPS Sales:headline-extraction]", payload)
}

function logHeadlineCandidates(payload) {
  console.log("[EQUIP:OPS Sales:headline-candidates]", payload)
}

const MIN_HEADLINE_CANDIDATE_LENGTH = 8

const HEADLINE_ROLE_WORDS_RE =
  /\b(technician|manager|director|engineer|specialist|consultant|coordinator|supervisor|analyst|executive|owner|founder|president|developer|representative|operator|administrator|biomedical|equipment|technologist|nurse|physician|assistant|lead|head|chief|partner|principal|architect|designer|strategist|associate|intern|student|retired|freelance|vp|svp|evp)\b/i

const HEADLINE_SEPARATOR_RE = /[|·•/*]/

const CONNECTION_DEGREE_RE = /\b(1st|2nd|3rd\+?|\d+(?:st|nd|rd|th)\+?)\b/i

const HEADLINE_RELATIONSHIP_ONLY_RE = /^(1st|2nd|3rd\+?|\d+(?:st|nd|rd|th)\+?)$/i

const HEADLINE_NAME_DEGREE_RE = /^.+\s*[·•]\s*(1st|2nd|3rd\+?|\d+(?:st|nd|rd|th)\+?)$/i

function isRelationshipBadgeHeadline(text) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return false
  if (HEADLINE_RELATIONSHIP_ONLY_RE.test(normalized)) return true
  if (HEADLINE_NAME_DEGREE_RE.test(normalized)) return true
  if (/[·•]/.test(normalized) && CONNECTION_DEGREE_RE.test(normalized) && !HEADLINE_ROLE_WORDS_RE.test(normalized)) {
    return true
  }
  if (CONNECTION_DEGREE_RE.test(normalized) && !HEADLINE_ROLE_WORDS_RE.test(normalized) && !/\bat\s+[A-Z]/i.test(normalized)) {
    const withoutDegree = normalized.replace(CONNECTION_DEGREE_RE, "").replace(/[·•|/*]/g, " ").trim()
    if (!withoutDegree || withoutDegree.split(/\s+/).length <= 4) return true
  }
  return false
}

function getHeadlineCandidateRejectReason(text, personName, options = {}) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return "empty"
  const minLength = options.minLength ?? MIN_HEADLINE_CANDIDATE_LENGTH

  if (personName && normalizeComparisonName(normalized) === normalizeComparisonName(personName)) {
    return "matches-person-name"
  }
  if (isRelationshipBadgeHeadline(normalized)) return "relationship-badge"
  if (HEADLINE_RELATIONSHIP_ONLY_RE.test(normalized)) return "relationship-only"
  if (/^(\d+(st|nd|rd|th)\+?)$/i.test(normalized.replace(/\s+/g, ""))) return "connection-degree-only"
  if (/\d[\d,]*\+?\s+(connections|followers)/i.test(normalized)) return "follower-count"
  if (/\bmutual connection/i.test(normalized)) return "mutual-connection"
  if (/\bverified\b/i.test(normalized) && !HEADLINE_ROLE_WORDS_RE.test(normalized)) return "verification-badge"
  if (/^\s*[^·•|/*]+\s*[·•|/*]\s*Present\s*$/i.test(normalized)) return "employment-present-line"
  if (/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\s*[-–—]\s*Present\b/i.test(normalized)) {
    return "employment-date-range"
  }
  if (isHeroContaminatedHeadlineText(normalized)) return "hero-contaminated"
  if (looksLikeLocationCompanyText(normalized)) return "location-text"
  if (isHeroUiContaminatedText(normalized)) return "ui-contaminated"
  if (normalized.length > 120) return "too-long"

  const hasRoleWord = HEADLINE_ROLE_WORDS_RE.test(normalized)
  const hasSeparator = HEADLINE_SEPARATOR_RE.test(normalized)
  const hasAtCompany = /\bat\s+[A-Z]/i.test(normalized)

  if (!hasRoleWord && !hasSeparator && !hasAtCompany) {
    if (normalized.length < minLength) return "too-short-no-signals"
    return "missing-occupational-signals"
  }
  if (normalized.length < minLength && !hasRoleWord && !hasAtCompany) return "too-short"
  return null
}

function isValidHeadlineCandidate(text, personName, options = {}) {
  return getHeadlineCandidateRejectReason(text, personName, options) === null
}

function scoreHeadlineCandidate(candidate, personName, nameNode) {
  const text = normalizeVisibleText(candidate.text)
  if (!text) return -100

  let score = 0
  if (HEADLINE_ROLE_WORDS_RE.test(text)) score += 12
  if (HEADLINE_SEPARATOR_RE.test(text)) score += 4
  if (/\bat\s+[A-Z]/i.test(text)) score += 6

  if (candidate.source === "hero.selector.text-body-medium") score += 8
  if (candidate.source === "hero.selector.headline-line") score += 14
  if (candidate.source === "hero.near-name.sibling") score += 10
  if (candidate.source === "hero.near-name.parent-scan") score += 5
  if (candidate.source === "hero.container.role-scan") score += 4

  if (nameNode && candidate.element) {
    if (candidate.element === nameNode.nextElementSibling) score += 15
    let sibling = nameNode.nextElementSibling
    for (let distance = 0; distance < 4 && sibling; distance += 1) {
      if (sibling === candidate.element || sibling.contains(candidate.element)) {
        score += Math.max(0, 12 - distance * 3)
        break
      }
      sibling = sibling.nextElementSibling
    }
  }

  if (isRelationshipBadgeHeadline(text)) score -= 50
  if (personName && normalizeComparisonName(text) === normalizeComparisonName(personName)) score -= 50

  return score
}

function pushHeadlineCandidate(bucket, seen, input) {
  const text = normalizeVisibleText(input.text)
  if (!text) return
  if (input.element?.closest?.('[data-view-name="profile-card-experience"], #experience')) return
  const key = `${input.source}|${text.toLowerCase()}`
  if (seen.has(key)) return
  seen.add(key)
  bucket.push({
    text,
    source: input.source,
    element: input.element ?? null,
  })
}

function collectHeadlineCandidates(container, personName, nameNode) {
  const candidates = []
  const seen = new Set()
  if (!container) return candidates

  const selectorText = normalizeVisibleText(
    queryTextInContainer(container, [
      "div.text-body-medium.break-words",
      ".pv-text-details__left-panel .text-body-medium",
      ".ph5.pb5 .text-body-medium",
      ".text-body-medium:not(.t-black--light)",
      ".top-card-layout__headline",
      "[data-view-name='profile-header'] .text-body-medium",
      ".headline-line",
    ]),
  )
  if (selectorText) {
    pushHeadlineCandidate(candidates, seen, {
      text: selectorText,
      source: "hero.selector.text-body-medium",
      element: null,
    })
  }

  for (const el of container.querySelectorAll(".headline-line, [class*='headline-line']")) {
    pushHeadlineCandidate(candidates, seen, {
      text: el.textContent,
      source: "hero.selector.headline-line",
      element: el,
    })
  }

  if (nameNode) {
    let sibling = nameNode.nextElementSibling
    for (let depth = 0; depth < 6 && sibling; depth += 1) {
      pushHeadlineCandidate(candidates, seen, {
        text: sibling.textContent,
        source: "hero.near-name.sibling",
        element: sibling,
      })
      sibling = sibling.nextElementSibling
    }

    const parent = nameNode.parentElement
    if (parent) {
      for (const el of parent.querySelectorAll("div, span, p")) {
        if (el === nameNode || el.contains(nameNode)) continue
        if (isInsideForbiddenProfileRegion(el)) continue
        pushHeadlineCandidate(candidates, seen, {
          text: el.textContent,
          source: "hero.near-name.parent-scan",
          element: el,
        })
      }
    }
  }

  for (const el of container.querySelectorAll("div, span, p")) {
    if (!isBindingNodeVisible(el)) continue
    if (el.closest('[data-view-name="profile-card-experience"], #experience')) continue
    const text = normalizeVisibleText(el.textContent)
    if (!text || text.length < 8 || text.length > 400) continue
    if (/,/.test(text) && /United States|Canada|Metropolitan|Area/i.test(text)) continue
    if (
      HEADLINE_ROLE_WORDS_RE.test(text) ||
      /\bat\s+[A-Z]/i.test(text) ||
      (HEADLINE_SEPARATOR_RE.test(text) && text.length <= 120)
    ) {
      pushHeadlineCandidate(candidates, seen, {
        text,
        source: "hero.container.role-scan",
        element: el,
      })
    }
  }

  return candidates
}

function resolveProfileHeadlineSelection(container, personName, nameNode, options = {}) {
  const rawCandidates = collectHeadlineCandidates(container, personName, nameNode)
  const rejected = []
  const validCandidates = []

  for (const candidate of rawCandidates) {
    const rejectReason = getHeadlineCandidateRejectReason(candidate.text, personName, options)
    if (rejectReason) {
      rejected.push({
        text: candidate.text,
        source: candidate.source,
        reject_reason: rejectReason,
      })
      continue
    }
    validCandidates.push({
      ...candidate,
      score: scoreHeadlineCandidate(candidate, personName, nameNode),
    })
  }

  validCandidates.sort((a, b) => b.score - a.score)
  const selected = validCandidates[0] ?? null

  const audit = {
    candidates: rawCandidates.map((candidate) => ({
      text: candidate.text,
      source: candidate.source,
      valid: !getHeadlineCandidateRejectReason(candidate.text, personName, options),
      score: scoreHeadlineCandidate(candidate, personName, nameNode),
      reject_reason: getHeadlineCandidateRejectReason(candidate.text, personName, options),
    })),
    selected_headline: selected?.text ?? null,
    selected_source: selected?.source ?? null,
    rejected,
  }
  if (options.logAudit !== false) {
    logHeadlineCandidates(audit)
  }

  return {
    headline: selected?.text ?? null,
    source: selected?.source ?? null,
    audit,
  }
}

const HERO_UI_ACTION_PHRASES = [
  "contact info",
  "message",
  "connect",
  "follow",
  "open to",
  "more",
  "show all",
]
const HERO_UI_ACTION_TEXT_RE =
  /\b(contact info|message|connect|follow|open to|contact|more|show all)\b|contact info(?=[A-Z])|message(?=[A-Z])|connect(?=[A-Z])|messageconnect|connectmessage/i

const HERO_CERTIFICATION_CONTEXT_RE =
  /\b(certif|licen[cs]e|credential|issued by|cbet|bmet|cres|certified|registration)\b/i
const HERO_KNOWN_CERT_ISSUER_RE =
  /\baami\b|association for the advancement of medical instrumentation|biomedical equipment technician certification/i
const HERO_EDUCATION_CONTEXT_RE = /\b(college|university|school|degree|studied at|education)\b/i
const HERO_EMPLOYER_CONTEXT_RE =
  /\b(hospital|health system|medical center|memorial|healthcare|clinic|employer|present|full-time)\b/i

function looksLikeLocationCompanyText(text) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return false
  if (/\b(United States|USA|Canada|Metropolitan Area)\b/i.test(normalized) && /,/.test(normalized)) return true
  if (/\b[A-Za-z .'-]+,\s*[A-Za-z .'-]+,\s*United States\b/i.test(normalized)) return true
  return false
}

function candidateKindFromSource(source) {
  if (source === "experience.current.company" || source === "experience.section.company") return "employment-plain-text"
  if (source === "top-card.headline-plain-text") return "headline"
  if (source?.includes("entity-line")) return "entity-line"
  if (source?.includes("anchor")) return "anchor"
  return "plain-text"
}

function assessCompanyCandidateText(text, options = {}) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) {
    return { text: null, classification: null, rejected: true, reject_reason: "empty" }
  }
  if (isHeroUiContaminatedText(normalized)) {
    return { text: normalized, classification: null, rejected: true, reject_reason: "ui-text-contaminated" }
  }
  if (looksLikeLocationCompanyText(normalized)) {
    return { text: normalized, classification: null, rejected: true, reject_reason: "location-text" }
  }
  if (isHeroMultiEntityConcatenated(normalized)) {
    return { text: normalized, classification: null, rejected: true, reject_reason: "multi-entity-concatenated" }
  }
  if (normalized.length > 80 && !options.allowLong) {
    return { text: normalized, classification: null, rejected: true, reject_reason: "overlong-text" }
  }
  const classification = classifyHeroCompanySignal({
    name: normalized,
    anchor: options.anchor ?? null,
    href: options.href ?? null,
    kind: options.kind ?? "plain-text",
  }).category
  if (classification !== "employer") {
    return {
      text: normalized,
      classification,
      rejected: true,
      reject_reason:
        classification === "education"
          ? "education-signal"
          : classification === "certification"
            ? "certification-signal"
            : "not-employer",
    }
  }
  return { text: normalized, classification, rejected: false, reject_reason: null }
}

function isCleanEmployerCompanyCandidate(text, options = {}) {
  const assessment = assessCompanyCandidateText(text, options)
  return !assessment.rejected && assessment.classification === "employer"
}

function sanitizeHeadlineBindingText(text, personName) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return null
  if (personName && !isValidHeadlineCandidate(normalized, personName)) return null
  if (isHeroContaminatedHeadlineText(normalized)) return null
  if (looksLikeLocationCompanyText(normalized)) return null
  if (isHeroUiContaminatedText(normalized)) return null
  if (normalized.length > 120) return null
  return normalized
}

function stripHeroUiPhrases(text) {
  let result = String(text ?? "")
  for (const phrase of HERO_UI_ACTION_PHRASES) {
    result = result.replace(new RegExp(phrase.replace(/\s+/g, "\\s+"), "gi"), " ")
  }
  return normalizeVisibleText(result)
}

function isHeroUiContaminatedText(text) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return false
  return HERO_UI_ACTION_TEXT_RE.test(normalized)
}

function splitHeroConcatenatedEntityLabels(text) {
  let cleaned = stripHeroUiPhrases(text)
  if (!cleaned) return []
  cleaned = cleaned.replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2")

  const dotParts = cleaned
    .split(/(?:\s*[·•,]\s*)/)
    .map((part) => normalizeVisibleText(part))
    .filter((part) => part && part.length >= 3 && part.length <= 120)
  if (dotParts.length > 1) return [...new Set(dotParts)]

  const words = cleaned.split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    const grouped = []
    let current = []
    for (const word of words) {
      const isTitleCase = /^[A-Z][a-z]/.test(word) && !/^[A-Z0-9.&'-]+$/.test(word)
      const currentAllCaps = current.length > 0 && current.every((part) => /^[A-Z0-9.&'-]+$/.test(part))
      if (isTitleCase && currentAllCaps && current.length > 0) {
        grouped.push(current.join(" "))
        current = [word]
      } else {
        current.push(word)
      }
    }
    if (current.length) grouped.push(current.join(" "))
    const normalizedGrouped = grouped
      .map((part) => normalizeVisibleText(part))
      .filter((part) => part && part.length >= 3 && part.length <= 120)
    if (normalizedGrouped.length > 1) return [...new Set(normalizedGrouped)]
  }

  const boundaryParts = cleaned
    .split(/(?<=[A-Z])(?=[A-Z][a-z])/)
    .map((part) => normalizeVisibleText(part))
    .filter((part) => part && part.length >= 3 && part.length <= 120)
  if (boundaryParts.length > 1) return [...new Set(boundaryParts)]

  const single = normalizeVisibleText(cleaned)
  return single ? [single] : []
}

function isHeroMultiEntityConcatenated(text) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return false
  const parts = splitHeroConcatenatedEntityLabels(normalized)
  if (parts.length > 1) return true
  const employerHits = (normalized.match(/\b(hospital|memorial|healthcare|medical center|health system)\b/gi) ?? [])
    .length
  const educationHits = (normalized.match(/\b(college|university|school)\b/gi) ?? []).length
  if (employerHits > 0 && educationHits > 0) return true
  if (looksLikeLocationCompanyText(normalized)) return true
  if (normalized.length > 80 && /[a-z][A-Z]/.test(normalized)) return true
  if (normalized.length > 80 && isHeroUiContaminatedText(normalized)) return true
  return false
}

function readIsolatedHeroLabel(el) {
  if (!(el instanceof Element)) return null
  if (el.querySelector('a[href*="/company/"], a[href*="/school/"]')) return null
  if (el.querySelector("button, [role='button']")) return null

  const childElements = [...el.children]
  if (childElements.length === 0) {
    return normalizeVisibleText(el.textContent)
  }
  if (childElements.length === 1) {
    return readIsolatedHeroLabel(childElements[0])
  }

  const labels = childElements
    .map((child) => readIsolatedHeroLabel(child))
    .filter((label) => Boolean(label))
  if (labels.length === 1) return labels[0]
  return null
}

function isHeroContaminatedHeadlineText(text) {
  const normalized = normalizeVisibleText(text)
  if (!normalized) return false
  if (isHeroUiContaminatedText(normalized)) return true
  if (/[·•]/.test(normalized)) return false
  return isHeroMultiEntityConcatenated(normalized)
}

function isHeroIsolatedLabelNode(el) {
  if (!(el instanceof Element)) return false
  if (!isBindingNodeVisible(el)) return false
  if (isInsideForbiddenProfileRegion(el)) return false
  const label = readIsolatedHeroLabel(el)
  if (!label) return false
  const aggregate = normalizeVisibleText(el.textContent)
  if (label !== aggregate) return false
  if (aggregate.length > 80 && !aggregate.includes("·")) return false
  return true
}

function getHeroSignalContextText(anchor) {
  if (!anchor) return ""
  const own = normalizeVisibleText(trimOrNull(anchor.textContent))
  const parent = anchor.parentElement
  const parentText = normalizeVisibleText(trimOrNull(parent?.textContent))
  if (parentText && /[·•]/.test(parentText)) {
    const segment =
      parentText
        .split(/[·•]/)
        .map((part) => normalizeVisibleText(part))
        .find((part) => part && (part === own || part.includes(own) || own.includes(part))) ?? own
    return segment.slice(0, 200)
  }
  const parts = [own]
  if (parentText && parentText !== own) parts.push(parentText)
  return parts.join(" ").slice(0, 200)
}

function isHeroEmploymentPlainTextElement(el) {
  if (!(el instanceof Element)) return false
  if (el.matches?.(".company-plain-text, [class*='company-plain-text'], [class*='company-plain']")) return true
  if (el.closest?.(".company-plain-text, [class*='company-plain-text'], [class*='company-plain']")) return true
  if (el.closest?.(".pv-text-details__right-panel, .pv-top-card--experience-list-item")) return true
  return false
}

function isHeroCertificationSignal(name, href, contextText) {
  const normalized = normalizeVisibleText(name)
  if (!normalized) return false
  if (HERO_KNOWN_CERT_ISSUER_RE.test(normalized)) return true
  if (/\/company\/aami\b/i.test(href ?? "")) return true
  if (HERO_CERTIFICATION_CONTEXT_RE.test(contextText) && !HERO_EMPLOYER_CONTEXT_RE.test(normalized)) return true
  return normalized.length <= 5 && HERO_CERTIFICATION_CONTEXT_RE.test(contextText)
}

function classifyHeroCompanySignal(input) {
  const name = normalizeVisibleText(input.name)
  const href = trimOrNull(input.href ?? input.anchor?.getAttribute?.("href"))
  const contextText = getHeroSignalContextText(input.anchor)

  if (input.kind === "headline") {
    if (HERO_EDUCATION_CONTEXT_RE.test(name)) {
      return { category: "education", dom_location: "headline-concatenated", score: 2 }
    }
    if (isHeroCertificationSignal(name, href, contextText)) {
      return { category: "certification", dom_location: "headline-concatenated", score: 3 }
    }
    return { category: "employer", dom_location: "headline-concatenated", score: 6 }
  }

  if (input.kind === "employment-plain-text") {
    return { category: "employer", dom_location: "employment-plain-text", score: 9 }
  }

  if (input.anchor && isSchoolEntityAnchor(input.anchor)) {
    return { category: "education", dom_location: "education-anchor", score: 2 }
  }

  if (HERO_EDUCATION_CONTEXT_RE.test(name) || (input.kind === "entity-line" && HERO_EDUCATION_CONTEXT_RE.test(contextText))) {
    return { category: "education", dom_location: "education-context", score: 2 }
  }

  if (isHeroCertificationSignal(name, href, contextText)) {
    return { category: "certification", dom_location: "certification-context", score: 3 }
  }

  if (
    isHeroEmploymentPlainTextElement(input.anchor) ||
    HERO_EMPLOYER_CONTEXT_RE.test(name) ||
    HERO_EMPLOYER_CONTEXT_RE.test(contextText) ||
    input.anchor?.closest?.(".pv-text-details__right-panel, .pv-top-card--experience-list-item")
  ) {
    const dom_location = isHeroEmploymentPlainTextElement(input.anchor)
      ? "employment-plain-text"
      : input.kind === "entity-line"
        ? "entity-line-employer"
        : describeElementForAudit(input.anchor) ?? "employer-anchor"
    return { category: "employer", dom_location, score: dom_location === "employment-plain-text" ? 9 : 8 }
  }

  if (input.kind === "entity-line") {
    return { category: "employer", dom_location: "entity-line-employer", score: 7 }
  }

  return {
    category: "employer",
    dom_location: input.anchor ? describeElementForAudit(input.anchor) ?? "employer-anchor" : "hero-plain-text",
    score: 5,
  }
}

function collectHeroCompanySignals(container, personName, headlineText) {
  const signals = []
  const rejected = []
  const seen = new Set()
  if (!container) return { signals, rejected }

  const pushRejected = (input) => {
    const company = normalizeVisibleText(input.company)
    if (!company) return
    const key = `rejected|${input.reject_reason}|${company}|${input.source ?? ""}`
    if (seen.has(key)) return
    seen.add(key)
    rejected.push({
      company,
      source: input.source ?? "hero.rejected",
      dom_location: input.dom_location ?? "hero-container",
      score: 0,
      selected: false,
      reject_reason: input.reject_reason,
    })
  }

  const pushSignal = (signal) => {
    const company = normalizeVisibleText(signal.company)
    if (!company) return
    if (personName && normalizeComparisonName(company) === normalizeComparisonName(personName)) return
    const key = `${signal.category}|${signal.source}|${company}|${signal.dom_location}`
    if (seen.has(key)) return
    seen.add(key)
    signals.push({ ...signal, company })
  }

  const emitHeroLabel = (rawLabel, meta) => {
    const label = normalizeVisibleText(rawLabel)
    if (!label || label.length < 3 || label.length > 120) return
    if (/technician|engineer|manager|director|specialist|coordinator|representative/i.test(label)) return

    if (isHeroUiContaminatedText(label) || isHeroMultiEntityConcatenated(label)) {
      const parts = splitHeroConcatenatedEntityLabels(label)
      if (parts.length > 1) {
        pushRejected({
          company: label,
          reject_reason: "multi-entity-concatenated",
          source: meta.source,
          dom_location: meta.dom_location,
        })
        for (const part of parts) {
          emitHeroLabel(part, {
            ...meta,
            source: `${meta.source}.split-label`,
          })
        }
        return
      }
      pushRejected({
        company: label,
        reject_reason: isHeroUiContaminatedText(label) ? "ui-text-contaminated" : "multi-entity-concatenated",
        source: meta.source,
        dom_location: meta.dom_location,
      })
      return
    }

    const classification = classifyHeroCompanySignal({
      name: label,
      anchor: meta.anchor ?? null,
      href: meta.href ?? null,
      kind: meta.kind,
    })
    const source =
      meta.source ??
      (meta.kind === "headline"
        ? "hero.employer.headline-concatenated"
        : meta.kind === "employment-plain-text"
          ? `hero.${classification.category}.employment-plain-text`
          : meta.kind === "entity-line"
            ? `hero.${classification.category}.entity-line-plain-text`
            : `hero.${classification.category}.${meta.kind ?? "label"}`)
    pushSignal({
      company: label,
      source,
      dom_location: classification.dom_location,
      score: classification.score,
      category: classification.category,
      anchor: meta.anchor ?? null,
      url: meta.url ?? null,
    })
  }

  for (const el of container.querySelectorAll(
    ".company-plain-text, [class*='company-plain-text'], [class*='company-plain'], span.company-plain-text",
  )) {
    if (!isHeroIsolatedLabelNode(el)) continue
    const text = readIsolatedHeroLabel(el)
    if (!text) continue
    emitHeroLabel(text, {
      anchor: el,
      kind: "employment-plain-text",
      dom_location: "employment-plain-text",
    })
  }

  for (const anchor of container.querySelectorAll('a[href*="/company/"], a[href*="/school/"]')) {
    if (isInsideForbiddenProfileRegion(anchor)) continue
    if (!isBindingNodeVisible(anchor)) continue
    const { name, url } = readCompanyFromAnchor(anchor)
    if (!name) continue
    const inEntityLine = Boolean(anchor.closest("[class*='entity-line'], .pv-text-details__right-panel, .ph5"))
    const classification = classifyHeroCompanySignal({
      name,
      url,
      anchor,
      href: url,
      kind: inEntityLine ? "entity-line" : "anchor",
    })
    pushSignal({
      company: name,
      source: `hero.${classification.category}.${inEntityLine ? "entity-line-anchor" : "company-anchor"}`,
      dom_location: classification.dom_location,
      score: classification.score,
      category: classification.category,
      anchor,
      url,
    })
  }

  const normalizedHeadline = normalizeVisibleText(headlineText)
  if (normalizedHeadline && isHeroContaminatedHeadlineText(normalizedHeadline)) {
    emitHeroLabel(normalizedHeadline, {
      kind: "headline",
      source: "hero.headline-contaminated",
      dom_location: "headline-concatenated",
    })
  } else if (normalizedHeadline && !/[·•]/.test(normalizedHeadline)) {
    const parsedHeadline = parseConcatenatedHeadlineTitleCompany(headlineText)
    if (parsedHeadline.company) {
      emitHeroLabel(parsedHeadline.company, {
        kind: "headline",
        source: "hero.employer.headline-concatenated",
        dom_location: "headline-concatenated",
      })
    }
  }

  for (const name of collectEntityLinePlainTextCompanies(container)) {
    emitHeroLabel(name, {
      kind: "entity-line",
      dom_location: "entity-line-plain-text",
    })
  }

  return { signals, rejected }
}

function selectPrimaryHeroEmployerSignal(signals) {
  const employers = signals.filter((signal) => signal.category === "employer")
  if (!employers.length) return null

  const domPriority = {
    "employment-plain-text": 0,
    "headline-concatenated": 1,
    "entity-line-employer": 2,
  }

  employers.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const aEmployerHint = HERO_EMPLOYER_CONTEXT_RE.test(a.company) ? 0 : 1
    const bEmployerHint = HERO_EMPLOYER_CONTEXT_RE.test(b.company) ? 0 : 1
    if (aEmployerHint !== bEmployerHint) return aEmployerHint - bEmployerHint
    const aPriority = domPriority[a.dom_location] ?? 20
    const bPriority = domPriority[b.dom_location] ?? 20
    if (aPriority !== bPriority) return aPriority - bPriority
    return a.company.localeCompare(b.company)
  })

  return employers[0]
}

function buildHeroCompanySignalsAudit(signals, primary, rejected = []) {
  const accepted = signals.map((signal) => ({
    company: signal.company,
    source: signal.source,
    dom_location: signal.dom_location,
    score: signal.score,
    selected:
      Boolean(primary) &&
      signal.category === primary.category &&
      signal.company === primary.company &&
      signal.source === primary.source,
  }))
  return [...accepted, ...rejected]
}

function detectCompanySignalInHeroContainer(container, personName, headlineText) {
  if (!container) {
    return { text: null, points: 0, signals: [], rejected: [], primary: null, audit: [] }
  }
  const { signals, rejected } = collectHeroCompanySignals(container, personName, headlineText)
  const primary = selectPrimaryHeroEmployerSignal(signals)
  const cleanText =
    primary && isCleanEmployerCompanyCandidate(primary.company, { anchor: primary.anchor ?? null, href: primary.url ?? null })
      ? primary.company
      : null
  return {
    text: cleanText,
    points: cleanText ? primary?.score ?? 0 : 0,
    signals,
    rejected,
    primary: cleanText ? primary : null,
    audit: buildHeroCompanySignalsAudit(signals, cleanText ? primary : null, rejected),
  }
}

function scoreHeroContainerCandidate(container, doc, expectedName) {
  const person = findPersonNameInContainer(container, expectedName)
  const headlineText = findHeadlineTextInHeroContainer(container, person.text ?? expectedName, person.node)
  const locationText = findLocationTextInHeroContainer(container, person.text ?? expectedName)
  const companySignal = detectCompanySignalInHeroContainer(container, person.text ?? expectedName, headlineText)

  const breakdown = {
    person_name: person.text ? (person.matched ? 12 : 8) : 0,
    profile_photo: 0,
    headline: headlineText ? 8 : 0,
    location: locationText ? 5 : 0,
    company: companySignal.points,
    penalties: 0,
    total: 0,
  }

  for (const img of container.querySelectorAll("img")) {
    if (!isBindingNodeVisible(img)) continue
    const src = readProfileImageSrc(img)
    if (!src || isProfileImageForbidden(img)) continue
    const { width, height } = readProfileImageDimensions(img)
    const rect = readProfileImageRect(img)
    const effectiveWidth = width || rect?.width || 0
    const effectiveHeight = height || rect?.height || 0
    if (isCoverOrBannerProfileImage(img, effectiveWidth, effectiveHeight)) continue
    if (effectiveWidth >= 80 && effectiveHeight >= 80) {
      breakdown.profile_photo = Math.max(breakdown.profile_photo, 10)
    } else if (effectiveWidth > 0 && effectiveHeight > 0) {
      breakdown.profile_photo = Math.max(breakdown.profile_photo, 4)
    }
  }

  const textLen = (container.textContent ?? "").length
  if (textLen > 12000) breakdown.penalties -= 6
  if (textLen > 25000) breakdown.penalties -= 8
  if (container.querySelector("#experience, [data-view-name='profile-card-experience']")) {
    breakdown.penalties -= 4
  }

  breakdown.total =
    breakdown.person_name +
    breakdown.profile_photo +
    breakdown.headline +
    breakdown.location +
    breakdown.company +
    breakdown.penalties

  return {
    breakdown,
    nameNode: person.node,
    contactName: person.text,
    headlineText,
    locationText,
    companyText: companySignal.text,
  }
}

function describeHeroSelectionReason(entry) {
  const parts = []
  if (entry.scores.person_name > 0) parts.push("person-name")
  if (entry.scores.profile_photo > 0) parts.push("profile-photo")
  if (entry.scores.headline > 0) parts.push("headline")
  if (entry.scores.location > 0) parts.push("location")
  if (entry.scores.company > 0) parts.push("company")
  return parts.length ? `hero-scoring:${parts.join("+")}` : "hero-scoring:low-signal"
}

function logHeroScoring(payload) {
  console.log("[Equipify Sales:hero-scoring]", payload)
}

const MIN_HERO_CONTAINER_SCORE = 10

function discoverProfileHeroByScoring(doc) {
  const expectedName = inferLinkedInProfileNameFromTitle(doc.title)
  const containers = collectHeroContainerCandidates(doc)
  const scored = []

  for (const container of containers) {
    const result = scoreHeroContainerCandidate(container, doc, expectedName)
    scored.push({
      selector: describeElementForAudit(container),
      scores: result.breakdown,
      total: result.breakdown.total,
      name_node: describeElementForAudit(result.nameNode),
      headline_preview: result.headlineText?.slice(0, 120) ?? null,
      location_preview: result.locationText?.slice(0, 80) ?? null,
      company_preview: result.companyText?.slice(0, 80) ?? null,
      container,
      nameNode: result.nameNode,
      headlineText: result.headlineText,
      contactName: result.contactName,
    })
  }

  scored.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total
    if (b.scores.profile_photo !== a.scores.profile_photo) {
      return b.scores.profile_photo - a.scores.profile_photo
    }
    return 0
  })
  const best = scored[0] ?? null
  const audit = {
    candidate_count: scored.length,
    candidates: scored.slice(0, 12).map(({ container, nameNode, headlineText, contactName, ...entry }) => entry),
    selected_container: best?.selector ?? null,
    selected_reason: best && best.total >= MIN_HERO_CONTAINER_SCORE ? describeHeroSelectionReason(best) : "none",
  }

  logHeroScoring(audit)

  if (!best || best.total < MIN_HERO_CONTAINER_SCORE) {
    return {
      topCard: null,
      nameNode: null,
      heroContainer: null,
      headlineText: null,
      contactName: null,
      source: "hero-scoring-none",
      scoring_audit: audit,
    }
  }

  return {
    topCard: best.container,
    nameNode: best.nameNode,
    heroContainer: best.container,
    headlineText: sanitizeHeadlineBindingText(best.headlineText, best.contactName ?? expectedName),
    contactName: best.contactName ?? expectedName,
    source: "hero-scoring",
    scoring_audit: audit,
  }
}

function discoverProfileHeroBinding(doc) {
  const scored = discoverProfileHeroByScoring(doc)
  if (scored.topCard) return scored

  const legacyTopCard = findProfileTopCardLegacy(doc)
  const discovered = discoverProfileTopCard(doc)
  const topCard = legacyTopCard ?? discovered.topCard
  const nameNode = discovered.nameNode ?? topCard?.querySelector("h1") ?? null
  const fallbackAudit = {
    candidate_count: scored.scoring_audit?.candidate_count ?? 0,
    candidates: scored.scoring_audit?.candidates ?? [],
    selected_container: describeElementForAudit(topCard),
    selected_reason: legacyTopCard
      ? "fallback-legacy-h1-top-card"
      : discovered.topCard
        ? "fallback-h1-discovery"
        : "fallback-none",
  }
  logHeroScoring(fallbackAudit)

  return {
    topCard,
    nameNode,
    heroContainer: findProfileHeroContainer(nameNode, topCard),
    headlineText: null,
    contactName: null,
    source: fallbackAudit.selected_reason,
    scoring_audit: fallbackAudit,
  }
}

function collectHeroTextSegments(nameNode, topCard, maxDepth = 8) {
  const segments = []
  if (!nameNode) return segments
  let node = nameNode.parentElement
  for (let depth = 0; depth < maxDepth && node; depth += 1) {
    for (const el of node.querySelectorAll("div, span, p, a")) {
      const text = trimOrNull(el.textContent)?.replace(/\s+/g, " ").slice(0, 200)
      if (!text || text.length < 3) continue
      segments.push({
        selector: describeElementForAudit(el),
        text,
        in_top_card: topCard?.contains(el) ?? false,
        depth_from_h1_parent: depth,
      })
    }
    node = node.parentElement
  }
  return segments.slice(0, 40)
}

function collectHeadlineTextSources(topCard, nameNode) {
  return {
    from_selectors: normalizeVisibleText(
      queryTextInContainer(topCard, [
        "div.text-body-medium.break-words",
        ".pv-text-details__left-panel .text-body-medium",
        ".ph5.pb5 .text-body-medium",
        ".text-body-medium:not(.t-black--light)",
        ".top-card-layout__headline",
        "[data-view-name='profile-header'] .text-body-medium",
      ]),
    ),
    near_name_node: normalizeVisibleText(trimOrNull(findHeadlineNearName(nameNode, null)?.textContent)),
    top_card_text_preview: trimOrNull(topCard?.textContent)?.replace(/\s+/g, " ").slice(0, 400) ?? null,
  }
}

function collectHeroBackgroundImageAudit(scope) {
  const results = []
  if (!scope || typeof window.getComputedStyle !== "function") return results
  for (const el of scope.querySelectorAll("*")) {
    if (!(el instanceof HTMLElement)) continue
    const style = window.getComputedStyle(el)
    const bg = style.backgroundImage
    if (!bg || bg === "none" || !bg.includes("url(")) continue
    results.push({
      selector: describeElementForAudit(el),
      background_image: bg.slice(0, 240),
      width: Math.round(el.offsetWidth),
      height: Math.round(el.offsetHeight),
    })
  }
  return results.slice(0, 12)
}

function buildCompanyCandidatesDiagnostic(
  doc,
  topCard,
  nameNode,
  headlineText,
  experienceEntries,
  personName,
) {
  const headlineSources = collectHeadlineTextSources(topCard, nameNode)
  const raw_text_segments = collectHeroTextSegments(nameNode, topCard)
  const entity_text = collectEntityLinePlainTextCompanies(topCard)
  const parsedHeadline = parseConcatenatedHeadlineTitleCompany(headlineText)
  const generated_candidates = []
  const rejected_candidates = []

  if (!topCard) {
    rejected_candidates.push({
      stage: "container-binding",
      reason: "top-card-null",
      detail: { name_node: describeElementForAudit(nameNode) },
    })
  }

  if (!trimOrNull(headlineText)) {
    rejected_candidates.push({
      stage: "headline-binding",
      reason: "headline-empty",
      detail: headlineSources,
    })
  }

  if (trimOrNull(headlineText) && !parsedHeadline.company) {
    rejected_candidates.push({
      stage: "headline-parse",
      reason: "concatenated-headline-no-company",
      detail: {
        headline_text: headlineText,
        normalized_headline: normalizeVisibleText(headlineText),
        parsed: parsedHeadline,
      },
    })
  }

  const currentExperience =
    experienceEntries.find((entry) => /\bpresent\b/i.test(entry.date_range ?? "")) ?? experienceEntries[0]
  if (!currentExperience?.company_name) {
    rejected_candidates.push({
      stage: "experience",
      reason: "no-present-experience-company",
      detail: { experience_entry_count: experienceEntries.length, entries: experienceEntries.slice(0, 3) },
    })
  } else {
    generated_candidates.push({
      stage: "experience",
      source: "experience.current.company",
      value: currentExperience.company_name,
    })
  }

  const topCardEntities = parseTopCardEntityAnchors(topCard)
  if (!topCardEntities.length) {
    rejected_candidates.push({
      stage: "top-card-anchors",
      reason: "no-company-or-school-anchors-in-top-card",
      detail: {
        top_card_selector: describeElementForAudit(topCard),
        company_anchor_count: topCard?.querySelectorAll('a[href*="/company/"]').length ?? 0,
        school_anchor_count: topCard?.querySelectorAll('a[href*="/school/"]').length ?? 0,
      },
    })
  } else {
    for (const entity of topCardEntities) {
      generated_candidates.push({
        stage: "top-card-anchors",
        source: entity.is_school ? "top-card.school-anchor" : "top-card.entity-anchor",
        value: entity.name,
      })
    }
  }

  if (!entity_text.length) {
    rejected_candidates.push({
      stage: "entity-line",
      reason: "no-plain-text-entity-segments",
      detail: { top_card_contains_middle_dot: /\u00b7|·/.test(topCard?.textContent ?? "") },
    })
  } else {
    for (const name of entity_text) {
      generated_candidates.push({
        stage: "entity-line",
        source: "top-card.entity-line-plain-text",
        value: name,
      })
    }
  }

  const topCompanyAnchor = findTopCardCompanyAnchor(topCard, personName, headlineText)
  if (!topCompanyAnchor) {
    rejected_candidates.push({
      stage: "top-card-company-anchor",
      reason: "findTopCardCompanyAnchor-returned-null",
      detail: { top_card_selector: describeElementForAudit(topCard) },
    })
  } else {
    generated_candidates.push({
      stage: "top-card-company-anchor",
      source: "top-card.company-anchor",
      value: normalizeVisibleText(topCompanyAnchor.textContent),
      href: trimOrNull(topCompanyAnchor.getAttribute("href")),
    })
  }

  if (parsedHeadline.company) {
    generated_candidates.push({
      stage: "headline-parse",
      source: "top-card.headline-plain-text",
      value: parsedHeadline.company,
    })
  }

  const heroCompanyDetection = detectCompanySignalInHeroContainer(topCard, personName, headlineText)
  logHeroCompanySignals({ candidates: heroCompanyDetection.audit ?? [] })
  if (heroCompanyDetection.text) {
    generated_candidates.push({
      stage: "hero-plain-text",
      source: "top-card.hero-plain-text-company",
      value: heroCompanyDetection.text,
    })
  }

  const docCompanyAnchorsOutsideTopCard = []
  for (const anchor of doc.querySelectorAll('a[href*="/company/"]')) {
    if (topCard?.contains(anchor)) continue
    if (isInsideForbiddenProfileRegion(anchor)) continue
    if (anchor.closest("aside, #activity, .feed-shared-update-v2")) continue
    docCompanyAnchorsOutsideTopCard.push({
      value: normalizeVisibleText(anchor.textContent),
      href: trimOrNull(anchor.getAttribute("href")),
      selector: describeElementForAudit(anchor),
    })
    if (docCompanyAnchorsOutsideTopCard.length >= 8) break
  }

  if (docCompanyAnchorsOutsideTopCard.length) {
    rejected_candidates.push({
      stage: "traversal-scope",
      reason: "company-anchors-exist-outside-bound-top-card",
      detail: docCompanyAnchorsOutsideTopCard,
    })
  }

  const segmentsMatchingSharp = raw_text_segments.filter((entry) => /sharp/i.test(entry.text ?? ""))
  if (segmentsMatchingSharp.length && !generated_candidates.some((entry) => /sharp/i.test(entry.value ?? ""))) {
    rejected_candidates.push({
      stage: "traversal-scope",
      reason: "visible-sharp-text-outside-candidate-generation",
      detail: segmentsMatchingSharp,
    })
  }

  if (personName) {
    for (const entry of [...generated_candidates]) {
      if (normalizeComparisonName(entry.value) === normalizeComparisonName(personName)) {
        rejected_candidates.push({
          stage: "person-name-filter",
          reason: "matches-person-name",
          detail: entry,
        })
      }
    }
  }

  return {
    raw_text_segments,
    headline_text: headlineText ?? null,
    headline_text_sources: headlineSources,
    entity_text,
    parsed_headline: parsedHeadline,
    generated_candidates,
    rejected_candidates,
  }
}

function logCompanyCandidatesDiagnostic(payload) {
  console.log("[Equipify Sales:company-candidates]", payload)
}

function logCompanyRanking(payload) {
  console.log("[Equipify Sales:company-ranking]", payload)
}

const COMPANY_RANKING_TIER_BY_SOURCE = {
  "experience.current.company": 1,
  "top-card.hero-plain-text-company": 2,
  "top-card.headline-plain-text": 2,
  "structured.json-ld": 3,
  "structured.linkedin-state": 3,
  "top-card.entity-anchor": 4,
  "top-card.school-anchor": 4,
  "top-card.company-anchor": 4,
  "top-card.entity-line-plain-text": 4,
  "top-card.company-url.slug": 4,
  "experience.section.company": 4,
  "activity-feed.company-anchor": 5,
  "repost.company-anchor": 6,
}

function companyRankingSourceGroup(source) {
  if (source === "experience.current.company" || source === "experience.section.company") return "experience"
  if (
    source === "top-card.hero-plain-text-company" ||
    source === "top-card.headline-plain-text"
  ) {
    return "hero"
  }
  if (source === "structured.json-ld" || source === "structured.linkedin-state") return "structured_linkedin_state"
  if (source === "activity-feed.company-anchor") return "activity_feed"
  if (source === "repost.company-anchor") return "repost"
  return "company_page_link"
}

function isActivityFeedRegion(el) {
  if (!el?.closest) return false
  if (el.closest("#activity, [data-view-name='profile-activity']")) return true
  return Boolean(
    el.closest(
      ".feed-shared-update-v2, .feed-shared-update, [data-view-name='feed-full-update'], [data-view-name='feed-commentary']",
    ),
  )
}

function isRepostFeedRegion(el) {
  const scope = el?.closest?.(
    ".feed-shared-update-v2, .feed-shared-update, [data-view-name='feed-full-update'], [data-view-name='feed-commentary']",
  )
  if (!scope) return false
  return /repost(ed|s)?/i.test(scope.textContent ?? "")
}

function computeCompanyRankingScore(candidate) {
  const tier = candidate.tier ?? COMPANY_RANKING_TIER_BY_SOURCE[candidate.source] ?? 4
  let score = (7 - tier) * 100
  if (candidate.source === "experience.current.company") score += 40
  if (candidate.inside_selected_hero) score += 25
  if (candidate.inside_experience_section) score += 30
  if (candidate.url) score += 5
  return score
}

function collectActivityAndRepostCompanyCandidates(doc) {
  const results = []
  const seen = new Set()
  for (const anchor of doc.querySelectorAll('a[href*="/company/"]:not([href*="/school/"])')) {
    if (!isActivityFeedRegion(anchor)) continue
    const { name, url } = readCompanyFromAnchor(anchor)
    if (!name) continue
    const key = `${name}|${url ?? ""}|${describeElementForAudit(anchor)}`
    if (seen.has(key)) continue
    seen.add(key)
    const isRepost = isRepostFeedRegion(anchor)
    results.push({
      name,
      url,
      anchor,
      source_container: isRepost ? "repost" : "activity-feed",
      source_selector: isRepost ? "repost.company-anchor" : "activity-feed.company-anchor",
      raw_value: trimOrNull(anchor.textContent) ?? name,
    })
  }
  return results
}

function buildRankedCompanyCandidate(input) {
  const source = input.source_selector
  const tier = COMPANY_RANKING_TIER_BY_SOURCE[source] ?? 4
  const anchor = input.anchor ?? null
  const element = anchor ?? input.element ?? null
  const candidate = {
    company: normalizeVisibleText(input.name),
    source,
    source_group: companyRankingSourceGroup(source),
    tier,
    container_selector: describeElementForAudit(element),
    inside_selected_hero: Boolean(input.topCard && element && input.topCard.contains(element)),
    inside_experience_section: Boolean(
      input.experienceSection && element && input.experienceSection.contains(element),
    ),
    inside_activity_feed: isActivityFeedRegion(element),
    url: input.url ?? null,
    anchor,
    raw_value: input.raw_value ?? input.name,
    source_container: input.source_container,
  }
  candidate.score = computeCompanyRankingScore(candidate)
  candidate.confidence = candidate.score
  return candidate
}

function collectProfileCompanyRankingCandidates(
  doc,
  topCard,
  experienceSection,
  personName,
  experienceEntries,
  headlineText,
) {
  const candidates = []
  const preRankingCandidates = []
  const currentExperience =
    experienceEntries.find((entry) => /\bpresent\b/i.test(entry.date_range ?? "")) ?? experienceEntries[0]
  const currentExperienceCompany = trimOrNull(currentExperience?.company_name)
  const parsedHeadline = parseConcatenatedHeadlineTitleCompany(headlineText)
  const heroCompanyDetection = detectCompanySignalInHeroContainer(topCard, personName, headlineText)
  logHeroCompanySignals({ candidates: heroCompanyDetection.audit ?? [] })
  const topCompanyAnchor = heroCompanyDetection.primary?.anchor ?? findTopCardCompanyAnchor(topCard, personName, headlineText)
  const topCardCompany = heroCompanyDetection.primary?.url
    ? { name: heroCompanyDetection.text, url: heroCompanyDetection.primary.url }
    : readCompanyFromAnchor(topCompanyAnchor)
  const heroPlainTextCompany = heroCompanyDetection
  const structuredCompany = readJsonLdOrganizationName(doc)

  const queueCandidate = (input) => {
    const text = normalizeVisibleText(input.name)
    if (!text) return
    const assessment = assessCompanyCandidateText(text, {
      anchor: input.anchor ?? null,
      href: input.url ?? null,
      kind: candidateKindFromSource(input.source_selector),
      allowLong: input.source_selector === "experience.current.company",
    })
    preRankingCandidates.push({
      text,
      source: input.source_selector,
      classification: assessment.classification,
      selected: false,
      rejected: assessment.rejected || assessment.classification !== "employer",
      reject_reason:
        assessment.rejected
          ? assessment.reject_reason
          : assessment.classification !== "employer"
            ? assessment.reject_reason
            : null,
    })
    if (assessment.rejected || assessment.classification !== "employer") return
    candidates.push(
      buildRankedCompanyCandidate({
        ...input,
        name: assessment.text,
        topCard,
        experienceSection,
      }),
    )
  }

  if (currentExperience?.company_name) {
    queueCandidate({
      name: currentExperience.company_name,
      source_container: "experience",
      source_selector: "experience.current.company",
      raw_value: currentExperience.company_name,
      url: currentExperience.linkedin_company_url ?? null,
      anchor: null,
    })
  }

  if (heroPlainTextCompany.text) {
    queueCandidate({
      name: heroPlainTextCompany.text,
      source_container: "top-card",
      source_selector: "top-card.hero-plain-text-company",
      raw_value: heroPlainTextCompany.text,
      url: heroPlainTextCompany.primary?.url ?? null,
      anchor: heroPlainTextCompany.primary?.anchor ?? null,
    })
  }

  if (parsedHeadline.company) {
    queueCandidate({
      name: parsedHeadline.company,
      source_container: "top-card",
      source_selector: "top-card.headline-plain-text",
      raw_value: parsedHeadline.company,
      url: null,
      anchor: null,
    })
  }

  if (structuredCompany) {
    queueCandidate({
      name: structuredCompany,
      source_container: "structured",
      source_selector: "structured.json-ld",
      raw_value: structuredCompany,
      url: null,
      anchor: null,
    })
  }

  for (const entity of parseTopCardEntityAnchors(topCard)) {
    if (entity.is_school && currentExperienceCompany) continue
    queueCandidate({
      name: entity.name,
      source_container: "top-card",
      source_selector: entity.is_school ? "top-card.school-anchor" : "top-card.entity-anchor",
      raw_value: entity.name,
      url: entity.url ?? null,
      anchor: entity.anchor,
    })
  }

  for (const entityName of collectEntityLinePlainTextCompanies(topCard)) {
    if (currentExperienceCompany && /college|university|school/i.test(entityName)) continue
    queueCandidate({
      name: entityName,
      source_container: "top-card",
      source_selector: "top-card.entity-line-plain-text",
      raw_value: entityName,
      url: null,
      anchor: null,
    })
  }

  if (topCardCompany.name) {
    queueCandidate({
      name: topCardCompany.name,
      source_container: "top-card",
      source_selector: "top-card.company-anchor",
      raw_value: trimOrNull(topCompanyAnchor?.textContent),
      url: topCardCompany.url,
      anchor: topCompanyAnchor,
    })
  } else if (topCompanyAnchor) {
    const slug = companyNameFromLinkedInCompanyUrl(topCardCompany.url ?? topCompanyAnchor.getAttribute("href"))
    if (slug) {
      queueCandidate({
        name: slug,
        source_container: "top-card",
        source_selector: "top-card.company-url.slug",
        raw_value: slug,
        url: normalizeLinkedInCompanyUrl(topCompanyAnchor.getAttribute("href")),
        anchor: topCompanyAnchor,
      })
    }
  }

  for (const entry of experienceEntries) {
    if (!entry.company_name) continue
    if (entry === currentExperience) continue
    queueCandidate({
      name: entry.company_name,
      source_container: "experience",
      source_selector: "experience.section.company",
      raw_value: entry.company_name,
      url: entry.linkedin_company_url ?? null,
      anchor: null,
    })
  }

  for (const activityCandidate of collectActivityAndRepostCompanyCandidates(doc)) {
    queueCandidate(activityCandidate)
  }

  return { candidates, preRankingCandidates }
}

function rankProfileCompanyCandidates(candidates, personName) {
  const ranked = []
  const seen = new Set()
  for (const candidate of candidates) {
    const sanitized = rejectCompanyIfPersonName(candidate.company, personName)
    if (!sanitized) continue
    if (
      !isCleanEmployerCompanyCandidate(sanitized, {
        anchor: candidate.anchor ?? null,
        href: candidate.url ?? null,
        kind: candidateKindFromSource(candidate.source),
        allowLong: candidate.source === "experience.current.company",
      })
    ) {
      continue
    }
    const key = `${candidate.source}|${sanitized}`
    if (seen.has(key)) continue
    seen.add(key)
    ranked.push({
      ...candidate,
      company: sanitized,
      score: computeCompanyRankingScore(candidate),
      confidence: computeCompanyRankingScore(candidate),
    })
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    if (b.score !== a.score) return b.score - a.score
    return a.company.localeCompare(b.company)
  })

  return ranked
}

function selectRankedCompanyCandidate(rankedCandidates) {
  return rankedCandidates.find((candidate) =>
    isCleanEmployerCompanyCandidate(candidate.company, {
      anchor: candidate.anchor ?? null,
      href: candidate.url ?? null,
      kind: candidateKindFromSource(candidate.source),
      allowLong: candidate.source === "experience.current.company",
    }),
  ) ?? null
}


function parseConcatenatedHeadlineTitleCompany(text) {
  const raw = normalizeVisibleText(text)
  if (!raw) return { title: null, company: null }
  const match = raw.match(/^(.+?[a-z0-9)\]])\s*([A-Z][A-Z][\w\s&.,'/-]+)$/)
  if (!match) return { title: raw, company: null }
  return {
    title: trimOrNull(match[1]),
    company: trimOrNull(match[2]),
  }
}

function companyNamesEquivalent(left, right) {
  const a = normalizeComparisonName(left)
  const b = normalizeComparisonName(right)
  return Boolean(a && b && a === b)
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function stripTrailingHeadlineSeparators(text) {
  return normalizeVisibleText(
    String(text ?? "")
      .replace(/\s*[|·•]\s*$/, "")
      .replace(/^\s*[|·•]\s*/, ""),
  )
}

function headlineContainsCompanyName(headline, companyName) {
  const headlineNorm = normalizeComparisonName(headline)
  const companyNorm = normalizeComparisonName(companyName)
  if (!headlineNorm || !companyNorm) return false
  if (headlineNorm === companyNorm) return true
  if (headlineNorm.endsWith(companyNorm)) return true
  if (headlineNorm.includes(companyNorm)) return true
  return false
}

function removeCompanySegmentsFromHeadline(headline, companyName) {
  const raw = normalizeVisibleText(headline)
  const company = normalizeVisibleText(companyName)
  if (!raw || !company) return { text: raw, removed: [] }

  const segments = raw.split(/\s*[|·•]\s*/).map((part) => normalizeVisibleText(part)).filter(Boolean)
  if (segments.length <= 1) return { text: raw, removed: [] }

  const removed = []
  const kept = segments.filter((segment) => {
    if (companyNamesEquivalent(segment, company)) {
      removed.push(segment)
      return false
    }
    return true
  })

  if (!removed.length) return { text: raw, removed: [] }
  const joined = stripTrailingHeadlineSeparators(
    kept
      .join(" · ")
      .replace(/\s*\|\s*/g, " · "),
  )
  return {
    text: joined,
    removed,
  }
}

function sanitizeHeadlineAfterCompanySelection(rawHeadline, companyName, options = {}) {
  const raw = normalizeVisibleText(rawHeadline)
  const company = normalizeVisibleText(companyName)
  const source = options.source ?? "post-company-selection"
  const removedCompanyTokens = []

  if (!raw) {
    const payload = {
      raw_headline: null,
      cleaned_headline: null,
      company_name: company,
      removed_company_tokens: [],
      source,
    }
    logHeadlineExtraction(payload)
    return payload
  }

  if (!company) {
    const payload = {
      raw_headline: raw,
      cleaned_headline: raw,
      company_name: null,
      removed_company_tokens: [],
      source,
    }
    logHeadlineExtraction(payload)
    return payload
  }

  let cleaned = raw

  const atMatch = cleaned.match(/^(.+?)\s+at\s+(.+?)(?:\s*[|·].*)?$/i)
  if (atMatch) {
    const atCompany = trimOrNull(atMatch[2]?.replace(/\s*[|·]\s*(Full-time|Part-time|Self-employed|Contract|Freelance|Internship).*$/i, ""))
    const atTitle = trimOrNull(atMatch[1])
    if (atTitle && atCompany && companyNamesEquivalent(atCompany, company)) {
      cleaned = atTitle
      removedCompanyTokens.push(company)
    }
  }

  if (headlineContainsCompanyName(cleaned, company)) {
    const parsed = parseConcatenatedHeadlineTitleCompany(cleaned)
    if (parsed.company && parsed.title && companyNamesEquivalent(parsed.company, company)) {
      cleaned = parsed.title
      if (!removedCompanyTokens.includes(parsed.company)) removedCompanyTokens.push(parsed.company)
    } else {
      const escaped = escapeRegExp(company)
      const suffixPatterns = [
        new RegExp(`^(.+?)\\s+${escaped}\\s*$`, "i"),
        new RegExp(`^(.+?)${escaped}\\s*$`, "i"),
      ]
      for (const pattern of suffixPatterns) {
        const match = cleaned.match(pattern)
        const titlePart = trimOrNull(match?.[1])
        if (titlePart && !companyNamesEquivalent(titlePart, company)) {
          cleaned = titlePart
          if (!removedCompanyTokens.includes(company)) removedCompanyTokens.push(company)
          break
        }
      }
    }
  }

  const segmented = removeCompanySegmentsFromHeadline(cleaned, company)
  if (segmented.removed.length) {
    cleaned = segmented.text ?? cleaned
    for (const token of segmented.removed) {
      if (!removedCompanyTokens.includes(token)) removedCompanyTokens.push(token)
    }
  }

  cleaned = stripTrailingHeadlineSeparators(cleaned)
  if (cleaned && companyNamesEquivalent(cleaned, company)) cleaned = null
  if (cleaned && headlineContainsCompanyName(cleaned, company)) {
    const reparsed = parseConcatenatedHeadlineTitleCompany(raw)
    if (reparsed.title && reparsed.company && companyNamesEquivalent(reparsed.company, company)) {
      cleaned = reparsed.title
      if (!removedCompanyTokens.includes(reparsed.company)) removedCompanyTokens.push(reparsed.company)
    }
  }

  const payload = {
    raw_headline: raw,
    cleaned_headline: cleaned,
    company_name: company,
    removed_company_tokens: removedCompanyTokens,
    source,
  }
  logHeadlineExtraction(payload)
  return payload
}

const HEADLINE_CERTIFICATION_INDICATORS_RE =
  /\b(OSHA|Six Sigma|Yellow Belt|Green Belt|Black Belt|CBET|AAMI|Certified|Certification|Certificate|PMP|CISSP|CompTIA|AWS|Azure|ITIL|Lean Six Sigma)\b/i

function splitHeadlineSegments(rawHeadline) {
  const normalized = normalizeVisibleText(rawHeadline)
  if (!normalized) return []
  return normalized
    .split(/\s*[|·•/*]\s*/)
    .map((segment) => normalizeVisibleText(segment))
    .filter(Boolean)
}

function classifyHeadlineSegment(segment) {
  const text = normalizeVisibleText(segment)
  if (!text) return { kind: "OTHER", text: null }

  if (HEADLINE_CERTIFICATION_INDICATORS_RE.test(text)) {
    return { kind: "CERTIFICATION", text }
  }
  if (HEADLINE_ROLE_WORDS_RE.test(text) || /\bat\s+[A-Z]/i.test(text)) {
    return { kind: "TITLE", text }
  }
  return { kind: "OTHER", text }
}

function parseStructuredProfileHeadline(rawHeadline) {
  const raw_headline = normalizeVisibleText(rawHeadline)
  const segments = splitHeadlineSegments(raw_headline)
  const certifications = []
  const ignored_segments = []
  let title = null

  if (segments.length === 0) {
    return { raw_headline: raw_headline || null, title: null, certifications, ignored_segments }
  }

  if (segments.length === 1) {
    const classification = classifyHeadlineSegment(segments[0])
    if (classification.kind === "TITLE") title = classification.text
    else if (classification.kind === "CERTIFICATION") certifications.push(classification.text)
    else if (classification.text) ignored_segments.push(classification.text)
    return { raw_headline, title, certifications, ignored_segments }
  }

  for (const segment of segments) {
    const classification = classifyHeadlineSegment(segment)
    if (classification.kind === "TITLE" && !title) {
      title = classification.text
    } else if (classification.kind === "CERTIFICATION") {
      certifications.push(classification.text)
    } else if (classification.text) {
      ignored_segments.push(classification.text)
    }
  }

  return { raw_headline, title, certifications, ignored_segments }
}

function logTitleClassification(payload) {
  console.log("[EQUIP:OPS Sales:title-classification]", payload)
}

function collectEntityLinePlainTextCompanies(topCard) {
  const names = []
  if (!topCard) return names
  for (const el of topCard.querySelectorAll("div, span, p, li")) {
    const text = trimOrNull(el.textContent)
    if (!text || !text.includes("·")) continue
    let childAlsoHas = false
    for (const child of el.querySelectorAll("div, span, p, li")) {
      if (child !== el && child.textContent?.includes("·")) {
        childAlsoHas = true
        break
      }
    }
    if (childAlsoHas) continue
    for (const part of text.split("·")) {
      const name = normalizeVisibleText(part)
      if (name && name.length >= 3 && name.length <= 120) names.push(name)
    }
  }
  return [...new Set(names)]
}

function collectRawCompanyCandidates(doc, topCard, experienceSection, headline, personName) {
  const raw = []
  const scopes = [
    { scope: topCard, source: "top-card-company-anchor" },
    { scope: experienceSection, source: "experience-company-anchor" },
  ]
  for (const { scope, source } of scopes) {
    if (!scope) continue
    for (const anchor of scope.querySelectorAll('a[href*="/company/"]')) {
      raw.push({
        name: normalizeVisibleText(anchor.textContent),
        href: trimOrNull(anchor.getAttribute("href")),
        source,
        forbidden: isInsideForbiddenProfileRegion(anchor),
        is_person_name:
          Boolean(personName) &&
          normalizeComparisonName(anchor.textContent) === normalizeComparisonName(personName),
      })
    }
  }
  const parsedHeadline = parseConcatenatedHeadlineTitleCompany(headline)
  if (parsedHeadline.company) {
    raw.push({
      name: parsedHeadline.company,
      href: null,
      source: "headline-concatenated-parse",
      forbidden: false,
      is_person_name: false,
    })
  }
  for (const name of collectEntityLinePlainTextCompanies(topCard)) {
    raw.push({
      name,
      href: null,
      source: "entity-line-plain-text",
      forbidden: false,
      is_person_name: Boolean(personName) && normalizeComparisonName(name) === normalizeComparisonName(personName),
    })
  }
  return raw.filter((entry) => entry.name)
}

function discoverMainContentContainer(doc, topCard) {
  if (!topCard || !(topCard instanceof Element)) return null

  const viewportWidth = doc.defaultView?.innerWidth ?? window.innerWidth ?? 1280
  const minColumnWidth = Math.floor(viewportWidth * 0.45)
  let node = topCard
  let best = null
  let bestWidth = 0

  for (let depth = 0; depth < 15 && node; depth += 1) {
    if (node === doc.documentElement) break
    if (isInsideForbiddenProfileRegion(node)) {
      node = node.parentElement
      continue
    }

    const width = node instanceof HTMLElement ? node.offsetWidth : 0
    const isMainLike =
      node.matches?.(
        "main, [role='main'], #main-content, .application-outlet, .scaffold-layout__main, .scaffold-layout__inner",
      ) ?? false

    if (isMainLike && width >= minColumnWidth) return node
    if (width >= minColumnWidth && width > bestWidth) {
      best = node
      bestWidth = width
    }
    node = node.parentElement
  }

  return best ?? topCard.closest("main, [role='main']") ?? topCard.parentElement
}

function isSchoolEntityAnchor(anchor) {
  const href = trimOrNull(anchor?.getAttribute("href"))
  return Boolean(href && /\/school\//i.test(href))
}

function parseTopCardEntityAnchors(topCard) {
  if (!topCard) return []
  const entities = []
  for (const anchor of topCard.querySelectorAll('a[href*="/company/"], a[href*="/school/"]')) {
    if (isInsideForbiddenProfileRegion(anchor)) continue
    const { name, url } = readCompanyFromAnchor(anchor)
    if (!name) continue
    entities.push({
      name,
      url,
      anchor,
      is_school: isSchoolEntityAnchor(anchor),
    })
  }
  return entities
}

function logDomMap(context) {
  console.log("[EQUIP:OPS Sales:dom-map]", {
    profile_name_node: describeElementForAudit(context.nameNode),
    profile_name_parent_chain: describeElementChain(context.nameNode),
    experience_heading: describeElementForAudit(context.experienceHeading),
    experience_heading_parent_chain: describeElementChain(context.experienceHeading),
    selected_top_card: describeElementForAudit(context.topCard),
    selected_experience_container: describeElementForAudit(context.experienceSection),
    selected_main_content_container: describeElementForAudit(context.mainContentContainer),
  })
}

function trimHtmlSnapshot(el, maxLen = 5000) {
  if (!el) return null
  const html = el.outerHTML ?? ""
  if (html.length <= maxLen) return html
  return `${html.slice(0, maxLen)}…[truncated ${html.length - maxLen} chars]`
}

function auditTopCardDiscovery(doc, topCard, nameNode) {
  const attempted = []
  for (const section of [
    ...doc.querySelectorAll("main section.artdeco-card"),
    ...doc.querySelectorAll("[data-view-name='profile-card']"),
  ]) {
    attempted.push({
      selector: describeElementForAudit(section),
      rejected: isInsideForbiddenProfileRegion(section)
        ? "forbidden-region"
        : section.closest("#activity, #education, #about, aside")
          ? "non-top-card-section"
          : !section.querySelector("h1.text-heading-xlarge, h1.break-words, h1")
            ? "missing-h1"
            : null,
    })
  }
  return {
    found: Boolean(topCard),
    selector: describeElementForAudit(topCard),
    discovery_name_node: describeElementForAudit(nameNode),
    text_preview: trimOrNull(topCard?.textContent)?.replace(/\s+/g, " ").slice(0, 200) ?? null,
    attempted_candidates: attempted.slice(0, 10),
  }
}

function auditExperienceDiscovery(doc, experienceSection) {
  const heading = findSectionHeadingElement(doc, "Experience")
  return {
    found: Boolean(experienceSection),
    selector: describeElementForAudit(experienceSection),
    experience_id_present: Boolean(doc.querySelector("#experience")),
    experience_view_present: Boolean(doc.querySelector('[data-view-name="profile-card-experience"]')),
    experience_heading: describeElementForAudit(heading),
    text_preview: trimOrNull(experienceSection?.textContent)?.replace(/\s+/g, " ").slice(0, 200) ?? null,
  }
}

function findCompanyBlockForSnapshot(doc, topCard) {
  return (
    topCard?.querySelector(".pv-text-details__right-panel") ??
    topCard?.querySelector(".pv-top-card--experience-list-item") ??
    topCard?.querySelector('a[href*="/company/"], a[href*="/school/"]')?.closest("div, span, p, li") ??
    doc.querySelector(".pv-text-details__right-panel") ??
    doc.querySelector("[data-view-name='profile-top-card']")
  )
}

function logDomSnapshot(doc, topCard, experienceSection) {
  const companyBlock = findCompanyBlockForSnapshot(doc, topCard)
  console.log("[EQUIP:OPS Sales:dom-snapshot]", {
    top_card_html: trimHtmlSnapshot(topCard),
    experience_html: trimHtmlSnapshot(experienceSection),
    company_block_html: trimHtmlSnapshot(companyBlock),
  })
}

function logExtractionAudit(payload) {
  console.log("[EQUIP:OPS Sales:extraction-audit]", payload)
}

function logHeroDiscovery(topCard) {
  console.log("[EQUIP:OPS Sales:hero-discovery]", {
    selected_container: describeElementForAudit(topCard),
    visible_text_preview: trimOrNull(topCard?.textContent)?.replace(/\s+/g, " ").slice(0, 300) ?? null,
  })
}

function logCompanySelection(extractionAudit, companySelection) {
  console.log("[EQUIP:OPS Sales:company-selection]", {
    company_candidates: extractionAudit.company_candidates ?? [],
    selected_company: companySelection.company_name ?? null,
    source: companySelection.source_selector ?? null,
  })
}

function logExperienceDiscovery(audit) {
  console.log("[EQUIP:OPS Sales:experience-discovery]", audit)
}

function logProfileImageAudit(payload) {
  console.log("[EQUIP:OPS Sales:profile-image]", payload)
}

function logDomAudit(payload) {
  console.log("[EQUIP:OPS Sales:dom-audit]", payload)
}

function buildDomAudit(doc, context) {
  const {
    nameNode,
    topCard,
    experienceSection,
    experienceHeading,
    profilePhotoUrl,
    headline,
    personName,
  } = context

  const h1s = []
  for (const h1 of doc.querySelectorAll("h1")) {
    h1s.push({
      text: trimOrNull(h1.textContent)?.replace(/\s+/g, " ").slice(0, 120) ?? null,
      selector: describeElementForAudit(h1),
      forbidden: isInsideForbiddenProfileRegion(h1),
      parent_chain: describeElementChain(h1),
    })
  }

  const heroContainer = findProfileHeroContainer(nameNode, topCard)
  const profileImagesSeen = new Set()
  const profile_images = []
  for (const scope of [heroContainer, topCard, nameNode?.parentElement].filter(Boolean)) {
    for (const img of scope.querySelectorAll("img")) {
      const src = readProfileImageSrc(img)
      const key = src ?? describeElementForAudit(img)
      if (profileImagesSeen.has(key)) continue
      profileImagesSeen.add(key)
      const dims = readProfileImageDimensions(img)
      profile_images.push({
        src,
        alt: trimOrNull(img.getAttribute("alt")),
        width: dims.width,
        height: dims.height,
        rect: readProfileImageRect(img),
        source_selector: describeElementForAudit(img),
        forbidden: isProfileImageForbidden(img),
        cover_or_banner: isCoverOrBannerProfileImage(img, dims.width, dims.height),
        in_top_card: topCard?.contains(img) ?? false,
        in_hero_container: heroContainer?.contains(img) ?? false,
      })
    }
  }

  const experience_headings = []
  for (const keyword of ["Experience", "Education", "Activity"]) {
    for (const el of doc.querySelectorAll("h1, h2, h3, h4, h5, h6, span, div, p, button, a")) {
      const textPreview = trimOrNull(el.textContent)?.replace(/\s+/g, " ").slice(0, 120)
      if (!textPreview || !new RegExp(`\\b${keyword}\\b`, "i").test(textPreview)) continue
      experience_headings.push({
        keyword,
        selector: describeElementForAudit(el),
        label: elementHeadingText(el),
        aria_label: trimOrNull(el.getAttribute("aria-label")),
        text_preview: textPreview,
        forbidden: isInsideForbiddenProfileRegion(el),
        parent_chain: describeElementChain(el),
      })
    }
  }

  const experience_container_nodes = []
  if (experienceSection) {
    for (const node of experienceSection.querySelectorAll("a, span, div, li, p")) {
      if (experience_container_nodes.length >= 10) break
      const text = trimOrNull(node.textContent)?.replace(/\s+/g, " ").slice(0, 120)
      if (!text || text.length < 2) continue
      experience_container_nodes.push({
        tag: node.tagName.toLowerCase(),
        text,
        selector: describeElementForAudit(node),
        href: trimOrNull(node.getAttribute?.("href")),
      })
    }
  }

  return {
    h1s,
    selected_h1_parent_chain: describeElementChain(nameNode),
    experience_headings: experience_headings.slice(0, 40),
    experience_heading_parent_chain: describeElementChain(experienceHeading ?? experienceSection),
    profile_images,
    hero_container: describeElementForAudit(heroContainer),
    top_card: describeElementForAudit(topCard),
    experience_container_html_preview: trimHtmlSnapshot(experienceSection, 2000),
    experience_container_nodes,
    company_candidates_raw: collectRawCompanyCandidates(
      doc,
      topCard,
      experienceSection,
      headline,
      personName,
    ),
    selected_profile_image: profilePhotoUrl ?? null,
    experience_section_found: Boolean(experienceSection),
  }
}

function buildExperienceDiscoveryAudit(doc, experienceSection, experienceHeading) {
  const target = "experience"
  const headingCandidates = []

  for (const el of doc.querySelectorAll("h1, h2, h3, h4, span, div, p, button, a")) {
    const textPreview = trimOrNull(el.textContent)?.replace(/\s+/g, " ").slice(0, 120)
    const ariaLabel = trimOrNull(el.getAttribute?.("aria-label"))
    const mentionsExperience =
      /experience/i.test(textPreview ?? "") || /experience/i.test(ariaLabel ?? "")
    if (!mentionsExperience) continue

    const label = elementHeadingText(el) ?? trimOrNull(ariaLabel)
    let reject_reason = null
    if (isInsideForbiddenProfileRegion(el)) reject_reason = "forbidden-region"
    else if (el.closest("aside, #activity, .feed-shared-update-v2")) reject_reason = "aside-or-activity"
    else if (!label) reject_reason = "heading-text-unreadable"
    else if (label.toLowerCase() !== target) reject_reason = `heading-text-mismatch:${label}`

    let resolved_container = null
    let container_reject = null
    if (!reject_reason) {
      resolved_container = findMeaningfulSectionContainer(el)
      if (!resolved_container) container_reject = "no-container"
      else if (isInsideForbiddenProfileRegion(resolved_container)) container_reject = "container-forbidden"
      else {
        const hasRows =
          Boolean(resolved_container.querySelector('li, [role="listitem"], a[href*="/company/"]')) ||
          (/\bpresent\b/i.test(resolved_container.textContent ?? "") &&
            /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})/i.test(
              resolved_container.textContent ?? "",
            ))
        if (!hasRows) container_reject = "container-missing-rows"
      }
    }

    headingCandidates.push({
      selector: describeElementForAudit(el),
      label,
      aria_label: ariaLabel,
      text_preview: textPreview,
      exact_match: label?.toLowerCase() === target,
      reject_reason: reject_reason ?? container_reject,
      resolved_container: describeElementForAudit(resolved_container),
    })
  }

  const rowCount = experienceSection ? collectExperienceRowCandidates(experienceSection).length : 0

  return {
    experience_heading_candidates: headingCandidates.slice(0, 25),
    selected_heading: describeElementForAudit(experienceHeading),
    selected_container: describeElementForAudit(experienceSection),
    parent_chain: describeElementChain(experienceSection ?? experienceHeading),
    visible_text_preview:
      trimOrNull(experienceSection?.textContent)?.replace(/\s+/g, " ").slice(0, 300) ?? null,
    row_count: rowCount,
    experience_id_present: Boolean(doc.querySelector("#experience")),
    experience_view_present: Boolean(doc.querySelector('[data-view-name="profile-card-experience"]')),
    experience_anchor_only: Boolean(
      doc.querySelector("#experience") &&
        !trimOrNull(doc.querySelector("#experience")?.textContent)?.replace(/\s+/g, " "),
    ),
  }
}

function isProfileImageForbidden(img) {
  if (isInsideForbiddenProfileRegion(img)) return true
  if (img.closest("nav, header, aside, #activity, .feed-shared-update-v2, #education, .scaffold-layout__aside"))
    return true
  if (img.closest('a[href*="/company/"], a[href*="/school/"]')) return true
  return false
}

function readProfileImageSrc(img) {
  const srcset = trimOrNull(img.getAttribute("srcset"))
  const srcsetUrl = srcset
    ?.split(",")
    .map((part) => part.trim().split(/\s+/)[0])
    .find(Boolean)
  const currentSrc =
    typeof img.currentSrc === "string" && trimOrNull(img.currentSrc) ? trimOrNull(img.currentSrc) : null
  return (
    currentSrc ??
    trimOrNull(img.getAttribute("src")) ??
    srcsetUrl ??
    trimOrNull(img.getAttribute("data-delayed-url")) ??
    trimOrNull(img.getAttribute("data-ghost-url"))
  )
}

function readProfileImageDimensions(img) {
  const width = Math.round(
    Number(img.getAttribute("width") ?? 0) || (img instanceof HTMLElement ? img.offsetWidth : 0) || 0,
  )
  const height = Math.round(
    Number(img.getAttribute("height") ?? 0) || (img instanceof HTMLElement ? img.offsetHeight : 0) || 0,
  )
  return { width, height }
}

function readProfileImageRect(img) {
  if (!(img instanceof HTMLElement) || typeof img.getBoundingClientRect !== "function") {
    return null
  }
  const rect = img.getBoundingClientRect()
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function isCoverOrBannerProfileImage(img, width, height) {
  if (width > 0 && height > 0) {
    const ratio = width / height
    if (ratio > 2.2 || ratio < 0.35) return true
    if (width >= 400 && height <= 180) return true
  }
  const classHint = `${img.className ?? ""} ${img.closest("[class]")?.className ?? ""}`.toLowerCase()
  return /cover|background|banner|hero-background|profile-background|top-card-background/.test(classHint)
}

function scoreProfileImageCandidate(img, nameNode, topCard) {
  let score = 0
  if (topCard?.contains(img)) score += 4
  if (nameNode?.parentElement?.contains(img)) score += 2
  if (
    img.matches?.(
      ".pv-top-card-profile-picture__image, .profile-photo-edit__preview, img[data-anonymize='headshot-photo'], .pv-top-card-member-photo",
    )
  ) {
    score += 6
  }
  const { width, height } = readProfileImageDimensions(img)
  if (width >= 80 && height >= 80) score += 3
  if (width > 0 && height > 0) {
    const ratio = width / height
    if (ratio >= 0.75 && ratio <= 1.33) score += 4
    else if (ratio > 2.2 || ratio < 0.35) score -= 6
  }
  if (nameNode && img.compareDocumentPosition?.(nameNode) & 4) score += 1
  return score
}

function findProfilePhotoUrl(doc, topCard, nameNode, heroContainerOverride = null) {
  const candidates = []
  const heroContainer = heroContainerOverride ?? findProfileHeroContainer(nameNode, topCard)
  const scopes = []
  if (heroContainer) scopes.push({ scope: heroContainer, source: "hero-container" })
  if (topCard && topCard !== heroContainer) scopes.push({ scope: topCard, source: "top-card" })
  if (nameNode?.parentElement) scopes.push({ scope: nameNode.parentElement, source: "name-parent" })
  const mainProfileArea = resolveMainProfileArea(doc)
  if (mainProfileArea && ![heroContainer, topCard, nameNode?.parentElement].includes(mainProfileArea)) {
    scopes.push({ scope: mainProfileArea, source: "main-profile-area" })
  }

  let imageCountInHero = 0
  let imageCountInTopCard = 0
  let imageCountNearName = 0
  const candidate_images = []
  const auditImagesSeen = new Set()

  function auditImage(img, source, options = {}) {
    const src = readProfileImageSrc(img)
    const key = `${source}|${describeElementForAudit(img)}|${src ?? ""}`
    if (auditImagesSeen.has(key)) return
    auditImagesSeen.add(key)
    const dims = readProfileImageDimensions(img)
    const rect = readProfileImageRect(img)
    candidate_images.push({
      src,
      src_attr: trimOrNull(img.getAttribute("src")),
      srcset: trimOrNull(img.getAttribute("srcset"))?.slice(0, 120) ?? null,
      current_src: typeof img.currentSrc === "string" ? trimOrNull(img.currentSrc) : null,
      alt: trimOrNull(img.getAttribute("alt")),
      width: dims.width || rect?.width || 0,
      height: dims.height || rect?.height || 0,
      rect,
      source_selector: `${source}.${describeElementForAudit(img)}`,
      forbidden: isProfileImageForbidden(img),
      cover_or_banner: isCoverOrBannerProfileImage(img, dims.width || rect?.width || 0, dims.height || rect?.height || 0),
      in_top_card: topCard?.contains(img) ?? false,
      in_hero_container: heroContainer?.contains(img) ?? false,
      ...options,
    })
  }

  if (heroContainer) imageCountInHero = heroContainer.querySelectorAll("img").length
  if (topCard) imageCountInTopCard = topCard.querySelectorAll("img").length
  if (nameNode?.parentElement) {
    imageCountNearName = nameNode.parentElement.querySelectorAll("img").length
  }

  let node = nameNode?.parentElement
  for (let depth = 0; depth < 10 && node; depth += 1) {
    for (const img of node.querySelectorAll("img")) {
      auditImage(img, `h1-ancestor-${depth}`, { traversal_only: true })
    }
    node = node.parentElement
  }

  let selectedSrc = null
  let selectedEntry = null
  let bestScore = Number.NEGATIVE_INFINITY

  for (const { scope, source } of scopes) {
    for (const img of scope.querySelectorAll("img")) {
      const src = readProfileImageSrc(img)
      const alt = trimOrNull(img.getAttribute("alt"))
      const { width, height } = readProfileImageDimensions(img)
      const rect = readProfileImageRect(img)
      const effectiveWidth = width || rect?.width || 0
      const effectiveHeight = height || rect?.height || 0
      const entry = {
        src,
        alt,
        width: effectiveWidth,
        height: effectiveHeight,
        rect,
        source_selector: `${source}.${describeElementForAudit(img)}`,
        accepted: false,
        reject_reason: null,
        score: 0,
      }

      if (!src || src.startsWith("data:")) {
        entry.reject_reason = "missing-src"
        candidates.push(entry)
        auditImage(img, source, { reject_reason: entry.reject_reason, selection_pass: true })
        continue
      }
      if (isProfileImageForbidden(img)) {
        entry.reject_reason = "forbidden-region"
        candidates.push(entry)
        auditImage(img, source, { reject_reason: entry.reject_reason, selection_pass: true })
        continue
      }
      if (isCoverOrBannerProfileImage(img, effectiveWidth, effectiveHeight)) {
        entry.reject_reason = "cover-or-banner"
        candidates.push(entry)
        auditImage(img, source, { reject_reason: entry.reject_reason, selection_pass: true })
        continue
      }
      if (
        effectiveWidth > 0 &&
        effectiveHeight > 0 &&
        (effectiveWidth < 80 || effectiveHeight < 80)
      ) {
        entry.reject_reason = "too-small"
        candidates.push(entry)
        auditImage(img, source, { reject_reason: entry.reject_reason, selection_pass: true })
        continue
      }

      const score = scoreProfileImageCandidate(img, nameNode, heroContainer ?? topCard)
      entry.score = score
      candidates.push(entry)
      auditImage(img, source, { reject_reason: null, selection_pass: true, score })
      if (score > bestScore) {
        bestScore = score
        selectedSrc = src
        selectedEntry = entry
      }
    }
  }

  if (selectedEntry) selectedEntry.accepted = true

  if (!selectedSrc) {
    selectedSrc = queryImageSrc(doc, [
      "img.pv-top-card-profile-picture__image",
      "img.profile-photo-edit__preview",
      "button.pv-top-card-profile-picture img",
      "img.pv-top-card-profile-picture__image--show",
      "img.pv-top-card-member-photo",
      "img[data-anonymize='headshot-photo']",
    ])
    if (selectedSrc) {
      candidates.push({
        src: selectedSrc,
        alt: null,
        width: null,
        height: null,
        rect: null,
        source_selector: "legacy-selector-fallback",
        accepted: true,
        reject_reason: null,
        score: 0,
      })
    }
  }

  logProfileImageAudit({
    hero_container_found: Boolean(heroContainer),
    hero_container_selector: describeElementForAudit(heroContainer),
    top_card_selector: describeElementForAudit(topCard),
    name_node_selector: describeElementForAudit(nameNode),
    image_count: {
      hero_container: imageCountInHero,
      top_card: imageCountInTopCard,
      name_parent: imageCountNearName,
      document: doc.querySelectorAll("img").length,
    },
    candidate_images,
    background_images_in_hero: collectHeroBackgroundImageAudit(heroContainer ?? topCard),
    selection_candidates: candidates,
    selected_profile_image: selectedSrc,
    selected_src: selectedSrc,
  })

  return selectedSrc
}

function findCompanyAnchorsInContainer(container) {
  if (!container) return []
  const anchors = []
  for (const anchor of container.querySelectorAll("a[href*='/company/']")) {
    if (isInsideForbiddenProfileRegion(anchor)) continue
    anchors.push(anchor)
  }
  return anchors
}

function queryText(doc, selectors) {
  for (const selector of selectors) {
    const el = doc.querySelector(selector)
    const text = trimOrNull(el?.textContent)
    if (text) return text
  }
  return null
}

function queryImageSrc(doc, selectors) {
  for (const selector of selectors) {
    const el = doc.querySelector(selector)
    const src =
      trimOrNull(el?.getAttribute("src")) ??
      trimOrNull(el?.getAttribute("data-delayed-url")) ??
      trimOrNull(el?.getAttribute("data-ghost-url"))
    if (src && !src.startsWith("data:")) return src
  }
  return null
}

function normalizeLinkedInCompanyUrl(href) {
  const raw = trimOrNull(href)
  if (!raw) return null
  try {
    const parsed = new URL(raw, window.location.href)
    if (!parsed.hostname.toLowerCase().includes("linkedin.com")) return null
    const match = parsed.pathname.match(/^(\/company\/[^/]+)/i)
    if (!match?.[1]) return null
    return `https://www.linkedin.com${match[1]}/`
  } catch {
    return null
  }
}

function normalizeLinkedInProfileUrl(href) {
  const raw = trimOrNull(href)
  if (!raw) return null
  try {
    const parsed = new URL(raw, window.location.href)
    if (!parsed.hostname.toLowerCase().includes("linkedin.com")) return null
    const match = parsed.pathname.match(/^(\/in\/[^/]+)/i)
    if (!match?.[1]) return null
    return `https://www.linkedin.com${match[1]}/`
  } catch {
    return null
  }
}

function parseLocationParts(location) {
  const raw = trimOrNull(location)
  if (!raw) return { city: null, state: null, location: null }
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean)
  if (parts.length >= 2) {
    return { city: parts[0], state: parts[parts.length - 1], location: raw }
  }
  return { city: null, state: parts[0] ?? null, location: raw }
}

function collectOrganizationNames(value) {
  if (!value) return []
  if (Array.isArray(value)) return value.flatMap((entry) => collectOrganizationNames(entry))
  if (typeof value !== "object") return []

  const record = value
  const typeValue = record["@type"]
  const types = Array.isArray(typeValue) ? typeValue : typeValue ? [typeValue] : []
  const names = []

  if (types.some((t) => typeof t === "string" && /organization|corporation|localbusiness|company/i.test(t))) {
    const name = trimOrNull(record.name)
    if (name) names.push(name)
  }

  if (record.organization) names.push(...collectOrganizationNames(record.organization))
  if (record.publisher) names.push(...collectOrganizationNames(record.publisher))
  if (record.mainEntity) names.push(...collectOrganizationNames(record.mainEntity))
  if (record["@graph"]) names.push(...collectOrganizationNames(record["@graph"]))

  return names
}

function readJsonLdOrganizationName(doc) {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]')
  for (const script of scripts) {
    const raw = script.textContent?.trim()
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw)
      const names = collectOrganizationNames(parsed)
      if (names.length > 0) return names[0]
    } catch {
      // ignore invalid JSON-LD
    }
  }
  return null
}

function inferCompanyNameFromLinkedInTitle(title) {
  const raw = trimOrNull(title)
  if (!raw) return null

  const withoutLinkedIn = raw.replace(/\s*[|\-–—]\s*LinkedIn\s*$/i, "").trim()
  if (!withoutLinkedIn) return null

  const companyMatch = withoutLinkedIn.match(/\bat\s+(.+)$/i)
  if (companyMatch?.[1]) return trimOrNull(companyMatch[1])

  const parts = withoutLinkedIn.split(/\s*[|\-–—]\s*/).map((part) => part.trim()).filter(Boolean)
  if (parts.length >= 2 && /linkedin/i.test(parts[parts.length - 1] ?? "")) {
    return trimOrNull(parts[parts.length - 2] ?? null)
  }

  if (parts.length === 1) return trimOrNull(parts[0] ?? null)
  return trimOrNull(parts[parts.length - 1] ?? null)
}

function inferCompanyNameFromPageTitle(title) {
  const raw = trimOrNull(title)
  if (!raw) return null
  const withoutSite = raw.replace(/\s*[|\-–—]\s*[^|\-–—]{1,40}$/u, "").trim()
  return trimOrNull(withoutSite) ?? raw
}

function websiteOriginFromUrl(url) {
  const raw = trimOrNull(url)
  if (!raw) return null
  if (detectSourcePlatform(raw) === "linkedin") return null
  try {
    const parsed = new URL(raw)
    if (!/^https?:$/i.test(parsed.protocol)) return null
    return `${parsed.protocol}//${parsed.host}`
  } catch {
    return null
  }
}

function findExternalWebsite(doc, scope = doc) {
  const anchors = (scope ?? doc).querySelectorAll('a[href^="http"]')
  for (const anchor of anchors) {
    const href = trimOrNull(anchor.getAttribute("href"))
    if (!href) continue
    try {
      const parsed = new URL(href)
      const host = parsed.hostname.toLowerCase()
      if (host.includes("linkedin.com")) continue
      if (/facebook|twitter|x\.com|instagram|youtube|tiktok|google|lnkd\.in/.test(host)) continue
      return `${parsed.protocol}//${parsed.host}`
    } catch {
      // ignore
    }
  }
  return null
}

function extractProfileWebsite(doc) {
  const contactSection =
    doc.querySelector("#top-card-text-contact-info") ??
    doc.querySelector('[data-view-name="profile-contact-info"]') ??
    doc.querySelector('[data-view-name="contact-info"]')

  if (contactSection) {
    const fromContact = findExternalWebsite(doc, contactSection)
    if (fromContact) return fromContact
  }

  const defs = extractDefinitionMap(doc)
  const websiteLabel = defs.website ?? defs["company website"]
  if (websiteLabel) {
    const normalized = websiteLabel.startsWith("http") ? websiteLabel : `https://${websiteLabel}`
    return websiteOriginFromUrl(normalized) ?? trimOrNull(normalized)
  }

  const aboutSection =
    doc.querySelector("#about")?.closest("section") ??
    doc.querySelector('[data-view-name="profile-about"]')
  if (aboutSection) {
    const fromAbout = findExternalWebsite(doc, aboutSection)
    if (fromAbout) return fromAbout
  }

  const topCard = doc.querySelector("main section.artdeco-card") ?? doc.querySelector("main")
  return findExternalWebsite(doc, topCard ?? doc)
}

function extractProfileLocation(topCard) {
  if (!topCard) return null
  const selectors = [
    ".pv-text-details__left-panel span.text-body-small.inline",
    "span.text-body-small.inline.t-black--light.break-words",
    ".text-body-small.inline.t-black--light",
    "span.text-body-small.inline",
  ]

  for (const selector of selectors) {
    for (const node of topCard.querySelectorAll(selector)) {
      if (isInsideForbiddenProfileRegion(node)) continue
      const text = trimOrNull(node.textContent)
      if (!text) continue
      if (/\d[\d,]*\+?\s+(connections|followers)/i.test(text)) continue
      if (/contact info|message|follow|connect/i.test(text)) continue
      if (text.length > 120) continue
      return text
    }
  }
  return null
}

function extractAboutText(doc) {
  const section =
    doc.querySelector("#about ~ div") ??
    doc.querySelector('[data-view-name="profile-about"]') ??
    doc.querySelector(".org-about-module__description") ??
    doc.querySelector(".break-words.white-space-pre-wrap")
  const text = trimOrNull(section?.textContent)
  if (text && text.length > 20) return text.slice(0, 1200)
  return null
}

function extractDefinitionMap(doc) {
  const map = {}
  doc.querySelectorAll("dl").forEach((dl) => {
    const terms = dl.querySelectorAll("dt")
    terms.forEach((dt) => {
      const label = trimOrNull(dt.textContent)?.toLowerCase()
      const dd = dt.nextElementSibling
      const value = trimOrNull(dd?.textContent)
      if (label && value) map[label] = value
    })
  })
  return map
}

function normalizeComparisonName(value) {
  return trimOrNull(value)?.toLowerCase().replace(/\s+/g, " ") ?? ""
}

function rejectCompanyIfPersonName(companyName, personName) {
  const company = normalizeVisibleText(companyName)
  if (!company) return null
  if (personName && normalizeComparisonName(company) === normalizeComparisonName(personName)) {
    return null
  }
  return company
}

function readCompanyFromAnchor(anchor) {
  if (!anchor) return { name: null, url: null }
  return {
    name: normalizeVisibleText(trimOrNull(anchor.textContent)),
    url: normalizeLinkedInCompanyUrl(anchor.getAttribute("href")),
  }
}

function companyNameFromLinkedInCompanyUrl(url) {
  const raw = trimOrNull(url)
  if (!raw) return null
  const match = raw.match(/\/company\/([^/?#]+)/i)
  if (!match?.[1]) return null
  const slug = decodeURIComponent(match[1]).replace(/-/g, " ")
  return normalizeVisibleText(slug)
}

function findTopCardCompanyAnchor(topCard, personName, headlineText) {
  if (!topCard) return null
  const detection = detectCompanySignalInHeroContainer(topCard, personName ?? null, headlineText ?? null)
  return detection.primary?.anchor ?? null
}

function pushCompanyCandidate(candidates, input) {
  const rawValue = trimOrNull(input.raw_value ?? input.name)
  const name = normalizeVisibleText(input.name ?? rawValue)
  if (!name) return
  candidates.push({
    name,
    source_container: input.source_container,
    source_selector: input.source_selector,
    raw_value: rawValue ?? name,
    url: input.url ?? null,
    anchor: input.anchor ?? null,
  })
}

function resolveProfileCompanyExtraction(
  doc,
  topCard,
  experienceSection,
  personName,
  experienceEntries,
  auditBag,
  headlineText,
) {
  const company_candidates = []
  const { candidates: rankingCandidates, preRankingCandidates } = collectProfileCompanyRankingCandidates(
    doc,
    topCard,
    experienceSection,
    personName,
    experienceEntries,
    headlineText,
  )
  const rankedCandidates = rankProfileCompanyCandidates(rankingCandidates, personName)
  const selectedRanked = selectRankedCompanyCandidate(rankedCandidates)

  let selected = null
  if (selectedRanked) {
    selected = {
      company_name: selectedRanked.company,
      linkedin_company_url: selectedRanked.url ?? null,
      source_container: selectedRanked.source_container,
      source_selector: selectedRanked.source,
      raw_value: selectedRanked.raw_value,
      anchor: selectedRanked.anchor ?? null,
    }
  }

  logHeroCompanyCandidates({
    candidates: preRankingCandidates.map((entry) => ({
      ...entry,
      selected:
        Boolean(selectedRanked) &&
        selectedRanked.source === entry.source &&
        selectedRanked.company === entry.text,
    })),
  })

  logCompanyFinalSelection({
    selected_company: selected?.company_name ?? null,
    selected_source: selected?.source_selector ?? null,
    raw_selected_value: selected?.raw_value ?? null,
    candidate_count: rankedCandidates.length,
    candidates: rankedCandidates.map((candidate) => ({
      company: candidate.company,
      source: candidate.source,
      tier: candidate.tier,
      score: candidate.score,
    })),
  })

  for (const candidate of rankedCandidates) {
    const auditEntry = {
      source: candidate.source_container,
      selector: candidate.source,
      value: candidate.raw_value ?? candidate.company,
      accepted: selectedRanked?.company === candidate.company && selectedRanked?.source === candidate.source,
      reject_reason: null,
      tier: candidate.tier,
      score: candidate.score,
    }
    const auditKey = `${auditEntry.source}|${auditEntry.selector}|${auditEntry.value}`
    if (!company_candidates.some((entry) => `${entry.source}|${entry.selector}|${entry.value}` === auditKey)) {
      company_candidates.push(auditEntry)
    }
  }

  if (auditBag) auditBag.company_candidates = company_candidates

  const rankingAudit = {
    selected_company: selected?.company_name ?? null,
    selected_source: selected?.source_selector ?? null,
    candidates: rankedCandidates.map((candidate) => ({
      company: candidate.company,
      source: candidate.source,
      source_group: candidate.source_group,
      score: candidate.score,
      tier: candidate.tier,
      container_selector: candidate.container_selector,
      inside_selected_hero: candidate.inside_selected_hero,
      inside_experience_section: candidate.inside_experience_section,
      inside_activity_feed: candidate.inside_activity_feed,
      confidence: candidate.confidence,
    })),
    hero_candidates: rankedCandidates
      .filter((candidate) => candidate.source_group === "hero")
      .map((candidate) => candidate.company),
    experience_candidates: rankedCandidates
      .filter((candidate) => candidate.source_group === "experience")
      .map((candidate) => candidate.company),
    activity_feed_candidates: rankedCandidates
      .filter((candidate) => candidate.source_group === "activity_feed")
      .map((candidate) => candidate.company),
    repost_candidates: rankedCandidates
      .filter((candidate) => candidate.source_group === "repost")
      .map((candidate) => candidate.company),
  }
  logCompanyRanking(rankingAudit)

  console.log("[EQUIP:OPS Sales:company]", {
    person_name: personName ?? null,
    candidate_company_names: rankedCandidates.map((candidate) => candidate.company),
    selected_company_name: selected?.company_name ?? null,
    source_container: selected?.source_container ?? null,
    source_selector: selected?.source_selector ?? null,
    raw_value: selected?.raw_value ?? null,
  })

  return (
    selected ?? {
      company_name: null,
      linkedin_company_url: null,
      source_container: null,
      source_selector: null,
      raw_value: null,
      anchor: null,
    }
  )
}

function resolveProfileTitleExtraction(topCard, experienceEntries, headlineParts, auditBag) {
  const candidates = []
  const title_candidates = []
  const currentExperience =
    experienceEntries.find((entry) => /\bpresent\b/i.test(entry.date_range ?? "")) ?? experienceEntries[0]

  if (currentExperience?.title) {
    candidates.push({
      title: currentExperience.title,
      source_container: "experience",
      source_selector: "experience.current.title",
      raw_value: currentExperience.title,
    })
  }

  if (headlineParts.title) {
    candidates.push({
      title: headlineParts.title,
      source_container: "top-card",
      source_selector: "top-card.headline",
      raw_value: headlineParts.title,
    })
  }

  for (const entry of experienceEntries) {
    if (!entry.title) continue
    candidates.push({
      title: entry.title,
      source_container: "experience",
      source_selector: "experience.section.title",
      raw_value: entry.title,
    })
  }

  let selected = null
  for (const candidate of candidates) {
    const normalized = normalizeVisibleText(candidate.title)
    const auditEntry = {
      source: candidate.source_container,
      selector: candidate.source_selector,
      value: candidate.raw_value ?? candidate.title,
      accepted: false,
    }
    if (normalized && isPlausibleJobTitle(normalized) && !selected) {
      auditEntry.accepted = true
      selected = {
        title: normalized,
        source_container: candidate.source_container,
        source_selector: candidate.source_selector,
        raw_value: candidate.raw_value,
      }
    }
    const auditKey = `${auditEntry.source}|${auditEntry.selector}|${auditEntry.value}`
    if (!title_candidates.some((entry) => `${entry.source}|${entry.selector}|${entry.value}` === auditKey)) {
      title_candidates.push(auditEntry)
    }
  }

  if (auditBag) auditBag.title_candidates = title_candidates

  console.log("[EQUIP:OPS Sales:title]", {
    source_container: selected?.source_container ?? null,
    source_selector: selected?.source_selector ?? null,
    raw_value: selected?.raw_value ?? null,
  })

  return selected?.title ?? null
}

function extractExperienceDateRange(itemText) {
  const raw = trimOrNull(itemText)
  if (!raw) return null
  const patterns = [
    /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\s*[-–—]\s*Present[^·]*/i,
    /\d{4}\s*[-–—]\s*Present[^·]*/i,
    /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\s*[-–—]\s*Present/i,
  ]
  for (const pattern of patterns) {
    const match = raw.match(pattern)
    if (match?.[0]) return trimOrNull(match[0])
  }
  if (/\bpresent\b/i.test(raw)) {
    return trimOrNull(raw.match(/[^·]{0,80}\bpresent\b[^·]{0,20}/i)?.[0] ?? null)
  }
  return null
}

function collectExperienceRowCandidates(section) {
  const rows = new Set()
  section
    .querySelectorAll(
      'li, [role="listitem"], div.pvs-list__paged-list-item, [data-view-name="profile-component-entity"]',
    )
    .forEach((el) => rows.add(el))

  if (rows.size === 0) {
    section.querySelectorAll("div, li, article").forEach((el) => {
      if (isInsideForbiddenProfileRegion(el)) return
      const text = el.textContent ?? ""
      if (!/\bpresent\b/i.test(text)) return
      if (!/(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})/i.test(text)) return
      if (text.length > 600) return
      const childMatches = [...el.querySelectorAll("div, li")].filter(
        (child) =>
          /\bpresent\b/i.test(child.textContent ?? "") && (child.textContent ?? "").length < 600,
      )
      if (childMatches.length === 0) rows.add(el)
    })
  }

  return [...rows]
}

function isExperienceDurationOrDateText(value) {
  const text = trimOrNull(value)
  if (!text) return true
  if (/^\d+\s+(mo|mos|month|months|yr|yrs|year|years)$/i.test(text)) return true
  if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})/i.test(text)) return true
  if (/\bpresent\b/i.test(text)) return true
  if (/·/.test(text) && /\d+\s+(mo|yr)/i.test(text)) return true
  return false
}

function isPlausibleJobTitle(value) {
  const text = normalizeVisibleText(value)
  if (!text || text.length < 3 || text.length > 120) return false
  if (isExperienceDurationOrDateText(text)) return false
  return true
}

function extractExperienceTitleFromRow(item, itemText, companyName) {
  for (const el of item.querySelectorAll("span, div, p")) {
    if (el.querySelector('a[href*="/company/"]')) continue
    if (el.closest('a[href*="/company/"]')) continue
    const text = normalizeVisibleText(el.textContent)
    if (!isPlausibleJobTitle(text)) continue
    if (text === companyName) continue
    return text
  }

  const legacyTitle = normalizeVisibleText(
    trimOrNull(
      item.querySelector(".t-bold span[aria-hidden='true']")?.textContent ??
        item.querySelector(".mr1.hoverable-link-text span")?.textContent ??
        item.querySelector("span[aria-hidden='true']")?.textContent,
    ),
  )
  if (legacyTitle && legacyTitle !== companyName && isPlausibleJobTitle(legacyTitle)) return legacyTitle

  const lines = (itemText ?? "")
    .split(/[\n·|]/)
    .map((line) => normalizeVisibleText(line))
    .filter(Boolean)

  for (const line of lines) {
    if (line === companyName) continue
    if (!isPlausibleJobTitle(line)) continue
    return line
  }
  return null
}

function extractExperienceEntries(doc) {
  const entries = []
  const seen = new Set()
  const section = findExperienceSection(doc)
  if (!section) return []

  for (const item of collectExperienceRowCandidates(section)) {
    if (isInsideForbiddenProfileRegion(item)) continue
    const companyAnchor = item.querySelector('a[href*="/company/"]')
    if (companyAnchor && isInsideForbiddenProfileRegion(companyAnchor)) continue
    const companyName = normalizeVisibleText(trimOrNull(companyAnchor?.textContent))
    const companyUrl = normalizeLinkedInCompanyUrl(companyAnchor?.getAttribute("href"))
    const itemText = normalizeVisibleText(item.textContent) ?? ""
    const title = extractExperienceTitleFromRow(item, itemText, companyName)
    const dateText = extractExperienceDateRange(itemText)
    const key = `${companyName ?? ""}|${title ?? ""}|${dateText ?? ""}`
    if (!companyName && !title) continue
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({
      company_name: companyName,
      title,
      linkedin_company_url: companyUrl,
      date_range: dateText,
    })
  }

  return entries.slice(0, 8)
}

function extractEducationEntries(doc) {
  const entries = []
  const seen = new Set()
  const section =
    doc.querySelector("#education")?.closest("section") ??
    doc.querySelector('[data-view-name="profile-card-education"]')

  const scope = section ?? doc
  scope.querySelectorAll('li, div.pvs-list__paged-list-item, [data-view-name="profile-component-entity"]').forEach((item) => {
    const schoolAnchor = item.querySelector('a[href*="/school/"], a[href*="/company/"]')
    const schoolName = trimOrNull(schoolAnchor?.textContent)
    const degree = trimOrNull(item.querySelector(".t-14.t-normal")?.textContent)
    const key = schoolName ?? ""
    if (!schoolName || seen.has(key)) return
    seen.add(key)
    entries.push({ school_name: schoolName, degree })
  })
  return entries.slice(0, 6)
}

function isPlausibleMetricText(text, pattern) {
  const raw = trimOrNull(text)
  if (!raw || raw.length > 80) return false
  if (/skip to|main content|keyboard shortcut|sign in|linkedin/i.test(raw)) return false
  return pattern.test(raw)
}

function extractScopedMetric(doc, pattern, scopes) {
  const roots = scopes.filter(Boolean)
  const seen = new Set()
  for (const root of roots) {
    for (const node of root.querySelectorAll("span, li, div")) {
      const text = trimOrNull(node.textContent)
      if (!text || seen.has(text)) continue
      seen.add(text)
      if (isPlausibleMetricText(text, pattern)) return text
    }
  }
  return null
}

function extractProfileConnectionsMetric(doc, topCard) {
  return extractScopedMetric(doc, /\d[\d,]*\+?\s+connections/i, [
    topCard,
    doc.querySelector("[data-view-name='profile-card']"),
    doc.querySelector("main section.artdeco-card"),
  ])
}

function extractProfileConnectionDegree(topCard) {
  if (!topCard) return null
  const scoped = [
    topCard.querySelector(".distance-badge"),
    topCard.querySelector("[class*='distance-badge']"),
    topCard,
  ].filter(Boolean)
  for (const node of scoped) {
    const text = trimOrNull(node.textContent)
    if (!text) continue
    const degreeMatch = text.match(/\b(1st|2nd|3rd\+?)\b/i)
    if (degreeMatch) return degreeMatch[1].replace(/\+$/, "")
  }
  return null
}

function extractProfileMutualConnectionsCount(topCard) {
  if (!topCard) return null
  const text = topCard.textContent ?? ""
  const match = text.match(/(\d[\d,]*)\+?\s+mutual\s+connection/i)
  if (!match) return null
  const parsed = Number.parseInt(match[1].replace(/,/g, ""), 10)
  return Number.isFinite(parsed) ? parsed : null
}

function extractCompanyFollowersMetric(doc) {
  return extractScopedMetric(doc, /\d[\d,]*\+?\s+followers/i, [
    doc.querySelector(".org-top-card"),
    doc.querySelector(".org-top-card-primary-content"),
    doc.querySelector("main section.artdeco-card"),
    doc.querySelector("[data-view-name='profile-card']"),
  ])
}

function extractCompanyEmployeeMetric(doc) {
  return extractScopedMetric(doc, /\d[\d,]*\+?\s+employees/i, [
    doc.querySelector(".org-top-card"),
    doc.querySelector(".org-top-card-summary-info-list"),
    doc.querySelector("main section.artdeco-card"),
  ]) ?? extractScopedMetric(doc, /\d[\d,–-]+\s+employees/i, [
    doc.querySelector(".org-top-card"),
    doc.querySelector(".org-top-card-summary-info-list"),
    doc.querySelector("main section.artdeco-card"),
  ])
}

function extractLinkedInProfile(doc) {
  const binding = discoverProfileHeroBinding(doc)
  const topCard = binding.topCard
  const nameNode = binding.nameNode
  const heroContainer = binding.heroContainer

  const experienceSection = findExperienceSection(doc)
  const experienceHeading = findSectionHeadingElement(doc, "Experience")
  const mainContentContainer = discoverMainContentContainer(doc, topCard)

  const contact_name =
    cleanLinkedInProfileName(binding.contactName) ??
    cleanLinkedInProfileName(
      queryTextInContainer(topCard, ["h1.text-heading-xlarge", "h1.break-words", "h1"]) ??
        trimOrNull(nameNode?.textContent),
    ) ??
    inferLinkedInProfileNameFromTitle(doc.title)

  const headlineSelection = resolveProfileHeadlineSelection(topCard, contact_name, nameNode)
  const headline = sanitizeHeadlineBindingText(
    headlineSelection.headline ??
      binding.headlineText ??
      queryTextInContainer(topCard, [
        "div.text-body-medium.break-words",
        ".pv-text-details__left-panel .text-body-medium",
        ".ph5.pb5 .text-body-medium",
        ".text-body-medium:not(.t-black--light)",
        ".top-card-layout__headline",
        "[data-view-name='profile-header'] .text-body-medium",
        ".headline-line",
      ]) ??
      trimOrNull(findHeadlineNearName(nameNode, contact_name)?.textContent),
    contact_name,
  )

  logCompanyCandidatesDiagnostic(
    buildCompanyCandidatesDiagnostic(
      doc,
      topCard,
      nameNode,
      headline,
      extractExperienceEntries(doc),
      contact_name,
    ),
  )

  const location = extractProfileLocation(topCard) ?? findLocationNearName(nameNode, topCard)

  const profile_photo_url = findProfilePhotoUrl(doc, topCard, nameNode, heroContainer)

  const experienceEntries = extractExperienceEntries(doc)
  const educationEntries = extractEducationEntries(doc)
  const extractionAudit = {}
  const companySelection = resolveProfileCompanyExtraction(
    doc,
    topCard,
    experienceSection,
    contact_name,
    experienceEntries,
    extractionAudit,
    headline,
  )
  const parsedHeadline = parseConcatenatedHeadlineTitleCompany(headline)
  const current_company = companySelection.company_name
  const headlineExtraction = sanitizeHeadlineAfterCompanySelection(headline, current_company, {
    source: companySelection.source_selector ?? "post-company-selection",
  })
  const sanitizedHeadline = headlineExtraction.cleaned_headline ?? headline
  const sanitizedHeadlineParts = parseLinkedInHeadline(sanitizedHeadline)
  const structuredHeadline = parseStructuredProfileHeadline(sanitizedHeadline)
  logTitleClassification({
    raw_headline: structuredHeadline.raw_headline,
    title: structuredHeadline.title,
    certifications: structuredHeadline.certifications,
    ignored_segments: structuredHeadline.ignored_segments,
  })
  let current_title =
    structuredHeadline.title ??
    resolveProfileTitleExtraction(topCard, experienceEntries, sanitizedHeadlineParts, extractionAudit) ??
    parsedHeadline.title ??
    sanitizedHeadlineParts.title
  if (
    current_company &&
    current_title &&
    headlineContainsCompanyName(current_title, current_company)
  ) {
    current_title =
      structuredHeadline.title ??
      sanitizedHeadlineParts.title ??
      parsedHeadline.title ??
      sanitizedHeadline
  }
  const job_title = current_title

  const linkedin_company_url = companySelection.linkedin_company_url
  const companyAnchor = companySelection.anchor ?? findTopCardCompanyAnchor(topCard, contact_name, headline)
  const company_logo_url =
    companyAnchor && topCard?.contains(companyAnchor)
      ? trimOrNull(companyAnchor.querySelector("img")?.getAttribute("src")) ??
        trimOrNull(companyAnchor.querySelector("img")?.getAttribute("data-delayed-url"))
      : null
  const website = extractProfileWebsite(doc)

  const locationParts = parseLocationParts(location)
  const connections = extractProfileConnectionsMetric(doc, topCard)
  const followers = extractCompanyFollowersMetric(doc)
  const connection_degree = extractProfileConnectionDegree(topCard)
  const mutual_connections_count = extractProfileMutualConnectionsCount(topCard)

  const rawProfileExtract = {
    linkedin_page_kind: "profile",
    contact_name,
    raw_headline: structuredHeadline.raw_headline ?? sanitizedHeadline,
    job_title,
    certifications: structuredHeadline.certifications,
    headline: structuredHeadline.raw_headline ?? sanitizedHeadline,
    title: job_title,
    location: locationParts.location,
    city: locationParts.city,
    state: locationParts.state,
    profile_photo_url,
    company_name: current_company,
    website,
    linkedin_company_url,
    company_logo_url,
    company_description: extractAboutText(doc),
    connections_count: connections,
    connection_degree,
    mutual_connections_count,
    followers_count: followers,
    experience_companies: experienceEntries,
    education_entries: educationEntries,
  }

  logHeroDiscovery(topCard)
  logExperienceDiscovery(
    buildExperienceDiscoveryAudit(doc, experienceSection, experienceHeading),
  )
  logCompanySelection(extractionAudit, companySelection)
  logDomAudit(
    buildDomAudit(document, {
      nameNode,
      topCard,
      experienceSection,
      experienceHeading,
      profilePhotoUrl: profile_photo_url,
      headline: sanitizedHeadline,
      personName: contact_name,
    }),
  )

  logExtractionAudit({
    profile_url: cleanPageUrl(window.location.href),
    profile_name: contact_name,
    top_card: auditTopCardDiscovery(doc, topCard, nameNode),
    experience_section: auditExperienceDiscovery(doc, experienceSection),
    company_candidates: extractionAudit.company_candidates ?? [],
    title_candidates: extractionAudit.title_candidates ?? [],
    experience_entries: experienceEntries.map((entry) => ({
      title: entry.title ?? null,
      company: entry.company_name ?? null,
      date_range: entry.date_range ?? null,
      current_role: /\bpresent\b/i.test(entry.date_range ?? ""),
    })),
    education_entries: educationEntries.map((entry) => ({
      school: entry.school_name ?? null,
    })),
    selected: {
      title: current_title,
      company: current_company,
      source: companySelection.source_selector,
    },
    hero_binding_source: binding.source,
  })
  logDomMap({
    nameNode,
    experienceHeading,
    topCard,
    experienceSection,
    mainContentContainer,
  })
  logDomSnapshot(doc, topCard, experienceSection)

  console.log("[EQUIP:OPS Sales:context]", "raw_profile_extract", rawProfileExtract)

  return rawProfileExtract
}

function extractLinkedInCompany(doc) {
  const company_name =
    queryText(doc, [
      "main h1.org-top-card-summary__title",
      "h1.org-top-card-summary__title",
      "h1[class*='org-top-card']",
      ".org-top-card-primary-content__title",
      "main h1.text-heading-xlarge",
      "main h1",
    ]) ?? inferCompanyNameFromLinkedInTitle(doc.title)

  const company_logo_url = queryImageSrc(doc, [
    "img.org-top-card-primary-content__logo",
    ".org-top-card-primary-content img",
    "img.org-top-card-primary-content__logo-image",
    "img[alt*='logo']",
  ])

  const defs = extractDefinitionMap(doc)
  const industry = defs.industry ?? queryText(doc, [".org-top-card-summary-info-list__info-item"])
  const employee_count = defs["company size"] ?? extractCompanyEmployeeMetric(doc)
  const employee_range = employee_count
  const headquarters = defs.headquarters ?? defs.location
  const founded = defs.founded ?? defs["founded year"]
  const specialties = defs.specialties
  const company_type = defs.type ?? defs["company type"]
  const followers_count = extractCompanyFollowersMetric(doc)
  const locationParts = parseLocationParts(headquarters)

  const websiteLink = doc.querySelector(
    'a[href^="http"]:not([href*="linkedin.com"])',
  )
  const websiteFromLink = websiteLink?.getAttribute("href")

  const keywords = specialties
    ? specialties
        .split(",")
        .map((part) => trimOrNull(part))
        .filter(Boolean)
    : []

  const office_locations = []
  if (headquarters) office_locations.push(headquarters)
  doc.querySelectorAll(".org-locations-module__location-card, .org-location-card").forEach((node) => {
    const text = trimOrNull(node.textContent)
    if (text && !office_locations.includes(text)) office_locations.push(text)
  })

  return {
    linkedin_page_kind: "company",
    company_name,
    company_logo_url,
    linkedin_company_url: normalizeLinkedInCompanyUrl(window.location.href),
    website: trimOrNull(websiteFromLink) ?? findExternalWebsite(doc),
    company_description: extractAboutText(doc),
    industry,
    employee_count,
    employee_range,
    founded,
    company_type,
    keywords,
    followers_count,
    location: headquarters ?? locationParts.location,
    city: locationParts.city,
    state: locationParts.state,
    office_locations: office_locations.slice(0, 8),
  }
}

function extractVisiblePageMetadata() {
  console.log("[EQUIP:OPS Sales] extractVisiblePageMetadata invoked")
  const sourceUrl = cleanPageUrl(window.location.href)
  const sourcePlatform = detectSourcePlatform(sourceUrl)
  const pageTitle = trimOrNull(document.title)
  const linkedinKind = sourcePlatform === "linkedin" ? detectLinkedInPageKind(sourceUrl) : null

  const ogSiteName = readMetaContent(document, [
    'meta[property="og:site_name"]',
    'meta[name="og:site_name"]',
  ])
  const ogTitle = readMetaContent(document, [
    'meta[property="og:title"]',
    'meta[name="og:title"]',
  ])
  const ogImage = readMetaContent(document, [
    'meta[property="og:image"]',
    'meta[name="og:image"]',
  ])
  const canonicalUrl = readCanonicalUrl(document)
  const jsonLdCompany = readJsonLdOrganizationName(document)

  let linkedinUrl = null
  if (sourcePlatform === "linkedin" && sourceUrl) {
    linkedinUrl = normalizeLinkedInProfileUrl(sourceUrl) ?? sourceUrl
  }

  const linkedinExtract =
    linkedinKind === "profile"
      ? extractLinkedInProfile(document)
      : linkedinKind === "company"
        ? extractLinkedInCompany(document)
        : {}

  const fallbackCompanyName =
    linkedinKind === "profile"
      ? null
      : trimOrNull(ogSiteName) ??
        jsonLdCompany ??
        (sourcePlatform === "linkedin"
          ? inferCompanyNameFromLinkedInTitle(ogTitle ?? pageTitle)
          : inferCompanyNameFromPageTitle(ogTitle ?? pageTitle))

  const profileCompanyName =
    linkedinKind === "profile"
      ? rejectCompanyIfPersonName(linkedinExtract.company_name, linkedinExtract.contact_name)
      : rejectCompanyIfPersonName(linkedinExtract.company_name, linkedinExtract.contact_name) ??
        fallbackCompanyName

  const website =
    trimOrNull(linkedinExtract.website) ??
    websiteOriginFromUrl(canonicalUrl) ??
    websiteOriginFromUrl(sourceUrl)

  const metadata = {
    page_title: pageTitle,
    company_name: profileCompanyName,
    website,
    linkedin_url: linkedinKind === "profile" ? linkedinUrl : linkedinExtract.linkedin_company_url ?? linkedinUrl,
    linkedin_company_url: linkedinExtract.linkedin_company_url ?? null,
    source_url: sourceUrl,
    source_platform: sourcePlatform === "linkedin" ? "linkedin" : "website",
    linkedin_page_kind: linkedinKind,
    og_site_name: ogSiteName,
    canonical_url: canonicalUrl,
    profile_photo_url: linkedinExtract.profile_photo_url ?? null,
    company_logo_url: linkedinExtract.company_logo_url ?? null,
    contact_name: linkedinExtract.contact_name ?? null,
    raw_headline: linkedinExtract.raw_headline ?? linkedinExtract.headline ?? null,
    job_title: linkedinExtract.job_title ?? linkedinExtract.title ?? null,
    certifications: linkedinExtract.certifications ?? [],
    headline: linkedinExtract.headline ?? null,
    title:
      linkedinExtract.job_title ??
      linkedinExtract.title ??
      parseLinkedInHeadline(linkedinExtract.headline ?? "").title ??
      null,
    location: linkedinExtract.location ?? null,
    city: linkedinExtract.city ?? null,
    state: linkedinExtract.state ?? null,
    company_description: linkedinExtract.company_description ?? null,
    industry: linkedinExtract.industry ?? null,
    employee_count: linkedinExtract.employee_count ?? null,
    employee_range: linkedinExtract.employee_range ?? null,
    founded: linkedinExtract.founded ?? null,
    company_type: linkedinExtract.company_type ?? null,
    keywords: linkedinExtract.keywords ?? [],
    followers_count: linkedinExtract.followers_count ?? null,
    connections_count: linkedinExtract.connections_count ?? null,
    connection_degree: linkedinExtract.connection_degree ?? null,
    mutual_connections_count: linkedinExtract.mutual_connections_count ?? null,
    office_locations: linkedinExtract.office_locations ?? [],
    experience_companies: linkedinExtract.experience_companies ?? [],
    education_entries: linkedinExtract.education_entries ?? [],
  }

  console.log("[EQUIP:OPS Sales:context]", "extract_visible_metadata", {
    platform: metadata.source_platform,
    kind: metadata.linkedin_page_kind,
    contact: metadata.contact_name,
    headline: metadata.headline,
    company: metadata.company_name,
    website: metadata.website,
    location: metadata.location,
  })

  if (metadata.linkedin_page_kind === "profile") {
    console.log("[EQUIP:OPS Sales:context]", "normalized_profile_payload", {
      person: {
        name: metadata.contact_name,
        title: metadata.title,
        headline: metadata.headline,
        location: metadata.location,
        linkedin_url: metadata.linkedin_url,
        profile_image_url: metadata.profile_photo_url,
      },
      company: {
        name: metadata.company_name,
        linkedin_company_url: metadata.linkedin_company_url,
        logo_url: metadata.company_logo_url,
      },
    })
  }

  return metadata
}

function readManifestVersion() {
  try {
    return chrome.runtime.getManifest()?.version ?? null
  } catch {
    return null
  }
}

function resolveLinkedInPageKindForStartup(url) {
  return (
    window.EquipifyGrowthLinkedInContext?.detectLinkedInPageKind?.(url) ??
    detectLinkedInPageKind(url)
  )
}

function emitStartupDiagnostic() {
  const url = window.location.href
  console.log("[EQUIP:OPS Sales:startup]", {
    url,
    pageKind: resolveLinkedInPageKindForStartup(url),
    manifestVersion: readManifestVersion(),
    contentScriptLoaded: true,
    metadataExtractorLoaded: typeof extractVisiblePageMetadata === "function",
  })
}

const HYDRATION_FIELD_SPECS = {
  profile_name: {
    keys: ["firstName", "lastName", "fullName", "publicIdentifier", "maidenName"],
    patterns: [/"firstName"\s*:/i, /"lastName"\s*:/i, /"publicIdentifier"\s*:/i],
  },
  headline: {
    keys: ["headline", "occupation", "tagline", "multiLocaleHeadline"],
    patterns: [/"headline"\s*:/i, /"occupation"\s*:/i],
  },
  company: {
    keys: ["companyName", "company", "currentCompany", "positions", "experience", "companyUrn"],
    patterns: [/"companyName"\s*:/i, /"positions"\s*:/i, /\/company\//i],
  },
  profile_image: {
    keys: [
      "profilePicture",
      "displayPictureUrl",
      "picture",
      "profilePictureDisplayImage",
      "photoFilterPicture",
      "vectorImage",
    ],
    patterns: [
      /"profilePicture"\s*:/i,
      /"displayPictureUrl"\s*:/i,
      /"profilePictureDisplayImage"\s*:/i,
      /profile-displayphoto/i,
      /profile-framedphoto/i,
    ],
  },
}

function safeParseJson(raw) {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function summarizeObjectKeys(value, maxDepth = 2, depth = 0) {
  if (!value || typeof value !== "object") return typeof value
  if (depth >= maxDepth) return Array.isArray(value) ? `array(${value.length})` : "object"
  if (Array.isArray(value)) return value.slice(0, 5).map((entry) => summarizeObjectKeys(entry, maxDepth, depth + 1))
  const keys = Object.keys(value)
  const summary = {}
  for (const key of keys.slice(0, 20)) {
    summary[key] = summarizeObjectKeys(value[key], maxDepth, depth + 1)
  }
  if (keys.length > 20) summary["…"] = `${keys.length - 20} more keys`
  return summary
}

function collectHydrationFieldHits(value, path = "root", hits = [], depth = 0) {
  if (!value || depth > 14 || hits.length > 80) return hits
  if (typeof value === "string") {
    if (/^https?:\/\/.+licdn\.com/i.test(value) && /profile|displayphoto|shrink_/i.test(value)) {
      hits.push({ field: "profile_image", path, preview: value.slice(0, 160) })
    }
    return hits
  }
  if (typeof value !== "object") return hits

  if (Array.isArray(value)) {
    for (let index = 0; index < Math.min(value.length, 12); index += 1) {
      collectHydrationFieldHits(value[index], `${path}[${index}]`, hits, depth + 1)
    }
    return hits
  }

  for (const [field, spec] of Object.entries(HYDRATION_FIELD_SPECS)) {
    for (const key of spec.keys) {
      if (!(key in value)) continue
      const entryValue = value[key]
      if (entryValue == null) continue
      hits.push({
        field,
        path: `${path}.${key}`,
        preview:
          typeof entryValue === "string"
            ? entryValue.slice(0, 160)
            : Array.isArray(entryValue)
              ? `array(${entryValue.length})`
              : typeof entryValue === "object"
                ? summarizeObjectKeys(entryValue, 1)
                : String(entryValue),
      })
    }
  }

  for (const [key, entryValue] of Object.entries(value)) {
    if (typeof entryValue !== "object" || entryValue === null) continue
    collectHydrationFieldHits(entryValue, `${path}.${key}`, hits, depth + 1)
  }
  return hits
}

function noteHydrationFieldAvailability(result, field, source, preview = null) {
  const bucket = result.field_availability[field]
  if (!bucket.sources.some((entry) => entry.source === source)) {
    bucket.sources.push({ source, preview })
  }
  bucket.found = true
}

function scanTextForHydrationPatterns(text, source, result) {
  if (!text || text.length < 8) return
  for (const [field, spec] of Object.entries(HYDRATION_FIELD_SPECS)) {
    if (!spec.patterns.some((pattern) => pattern.test(text))) continue
    noteHydrationFieldAvailability(result, field, `${source}:pattern`)
  }
}

function auditLinkedInHydrationState(doc) {
  const result = {
    window_globals: {},
    meta_tags: {},
    json_ld_scripts: [],
    application_json_scripts: [],
    code_elements: [],
    script_profile_signals: [],
    voyager_bootstrap_blocks: [],
    parsed_field_hits: [],
    field_availability: {
      profile_name: { found: false, sources: [] },
      headline: { found: false, sources: [] },
      company: { found: false, sources: [] },
      profile_image: { found: false, sources: [] },
    },
    notes: [],
  }

  const globalNames = [
    "__INITIAL_STATE__",
    "__APOLLO_STATE__",
    "__PRELOADED_STATE__",
    "__NUXT__",
    "__REDUX_STATE__",
    "__data",
  ]
  for (const name of globalNames) {
    try {
      if (!(name in window)) continue
      const value = window[name]
      result.window_globals[name] = {
        present: true,
        type: Array.isArray(value) ? "array" : typeof value,
        summary: summarizeObjectKeys(value, 2),
      }
      for (const hit of collectHydrationFieldHits(value, name)) {
        result.parsed_field_hits.push(hit)
        noteHydrationFieldAvailability(result, hit.field, hit.path, hit.preview)
      }
    } catch {
      result.window_globals[name] = { present: true, readable: false }
    }
  }

  const linkedinWindowKeys = []
  for (const key of [
    "require",
    "Ember",
    "__como_module_cache__",
    "__webpack_chunk_load__",
    "webpackChunklinkedin_web",
    "webpackChunk_ember_auto_import_",
  ]) {
    try {
      if (key in window) linkedinWindowKeys.push(key)
    } catch {
      // ignore inaccessible window probes
    }
  }
  result.window_globals.linkedin_like_keys = linkedinWindowKeys

  result.meta_tags = {
    og_title: readMetaContent(doc, ['meta[property="og:title"]', 'meta[name="og:title"]']),
    og_image: readMetaContent(doc, ['meta[property="og:image"]', 'meta[name="og:image"]']),
    og_description: readMetaContent(doc, [
      'meta[property="og:description"]',
      'meta[name="og:description"]',
    ]),
  }
  if (result.meta_tags.og_title) {
    noteHydrationFieldAvailability(result, "profile_name", "meta:og:title", result.meta_tags.og_title)
  }
  if (result.meta_tags.og_image) {
    noteHydrationFieldAvailability(result, "profile_image", "meta:og:image", result.meta_tags.og_image)
  }
  if (result.meta_tags.og_description) {
    noteHydrationFieldAvailability(result, "headline", "meta:og:description", result.meta_tags.og_description)
  }

  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = trimOrNull(script.textContent)
    const parsed = safeParseJson(raw)
    const entry = {
      id: describeElementForAudit(script),
      parse_ok: Boolean(parsed),
      keys: parsed && typeof parsed === "object" ? Object.keys(parsed).slice(0, 12) : [],
      preview: raw?.slice(0, 240) ?? null,
    }
    result.json_ld_scripts.push(entry)
    if (parsed) {
      scanTextForHydrationPatterns(raw, "json-ld", result)
      for (const hit of collectHydrationFieldHits(parsed, "json-ld")) {
        result.parsed_field_hits.push(hit)
        noteHydrationFieldAvailability(result, hit.field, hit.path, hit.preview)
      }
    }
  }

  for (const script of doc.querySelectorAll('script[type="application/json"]')) {
    const raw = trimOrNull(script.textContent)
    const parsed = safeParseJson(raw)
    const entry = {
      id: describeElementForAudit(script),
      parse_ok: Boolean(parsed),
      byte_length: raw?.length ?? 0,
      keys: parsed && typeof parsed === "object" ? Object.keys(parsed).slice(0, 12) : [],
      preview: raw?.slice(0, 240) ?? null,
    }
    result.application_json_scripts.push(entry)
    if (parsed) {
      scanTextForHydrationPatterns(raw, "application/json", result)
      for (const hit of collectHydrationFieldHits(parsed, "application/json")) {
        result.parsed_field_hits.push(hit)
        noteHydrationFieldAvailability(result, hit.field, hit.path, hit.preview)
      }
    }
    if (result.application_json_scripts.length >= 12) break
  }

  for (const code of doc.querySelectorAll("code")) {
    const raw = trimOrNull(code.textContent)
    if (!raw || raw.length < 12) continue
    const parsed = safeParseJson(raw)
    const hasVoyagerRequest = /\/voyager\/api\//i.test(raw)
    const hasBprGuid = /bpr-guid-/i.test(raw) || /datalet-bpr-guid/i.test(code.id ?? "")
    const entry = {
      id: code.id || describeElementForAudit(code),
      parse_ok: Boolean(parsed),
      byte_length: raw.length,
      has_voyager_request: hasVoyagerRequest,
      has_bpr_guid: hasBprGuid,
      preview: raw.slice(0, 240),
    }
    result.code_elements.push(entry)
    if (hasVoyagerRequest || hasBprGuid) result.voyager_bootstrap_blocks.push(entry)

    if (parsed) {
      scanTextForHydrationPatterns(raw, `code:${entry.id}`, result)
      for (const hit of collectHydrationFieldHits(parsed, `code:${entry.id}`)) {
        result.parsed_field_hits.push(hit)
        noteHydrationFieldAvailability(result, hit.field, hit.path, hit.preview)
      }
    } else {
      scanTextForHydrationPatterns(raw, `code:${entry.id}`, result)
    }
    if (result.code_elements.length >= 24) break
  }

  let scriptScanCount = 0
  for (const script of doc.querySelectorAll("script:not([src])")) {
    const raw = trimOrNull(script.textContent)
    if (!raw || raw.length < 40) continue
    scriptScanCount += 1
    const signals = []
    if (/"firstName"\s*:/.test(raw)) signals.push("firstName")
    if (/"headline"\s*:/.test(raw)) signals.push("headline")
    if (/"companyName"\s*:/.test(raw)) signals.push("companyName")
    if (/"profilePicture"\s*:/.test(raw)) signals.push("profilePicture")
    if (/\/voyager\/api\//.test(raw)) signals.push("voyager-api")
    if (/"included"\s*:\s*\[/.test(raw)) signals.push("included-array")
    if (!signals.length) continue

    result.script_profile_signals.push({
      index: scriptScanCount,
      id: script.id || describeElementForAudit(script),
      byte_length: raw.length,
      signals,
      preview: raw.slice(0, 240),
    })
    for (const signal of signals) {
      if (signal === "firstName") noteHydrationFieldAvailability(result, "profile_name", `script:${scriptScanCount}`)
      if (signal === "headline") noteHydrationFieldAvailability(result, "headline", `script:${scriptScanCount}`)
      if (signal === "companyName" || signal === "voyager-api") {
        noteHydrationFieldAvailability(result, "company", `script:${scriptScanCount}`)
      }
      if (signal === "profilePicture") {
        noteHydrationFieldAvailability(result, "profile_image", `script:${scriptScanCount}`)
      }
    }
    if (result.script_profile_signals.length >= 16) break
  }

  if (!result.window_globals.__INITIAL_STATE__?.present) {
    result.notes.push("window.__INITIAL_STATE__ not present (expected on LinkedIn; LinkedIn is Ember/Voyager, not React SSR)")
  }
  if (!result.window_globals.__APOLLO_STATE__?.present) {
    result.notes.push("window.__APOLLO_STATE__ not present (LinkedIn does not expose Apollo cache on window)")
  }
  if (result.voyager_bootstrap_blocks.length) {
    result.notes.push(
      "Found Voyager bootstrap code blocks (bpr-guid / voyager request metadata). Full payloads may be in adjacent code siblings or fetched after JS boot.",
    )
  } else {
    result.notes.push(
      "No Voyager bpr-guid bootstrap blocks in static DOM — modern profile pages often hydrate via runtime /voyager/api fetch only.",
    )
  }
  if (result.field_availability.company.found && !result.field_availability.profile_name.found) {
    result.notes.push("Company-like keys found without explicit profile name keys in scanned static payloads.")
  }

  result.summary = {
    static_dom_has_profile_name: result.field_availability.profile_name.found,
    static_dom_has_headline: result.field_availability.headline.found,
    static_dom_has_company: result.field_availability.company.found,
    static_dom_has_profile_image: result.field_availability.profile_image.found,
    voyager_bootstrap_block_count: result.voyager_bootstrap_blocks.length,
    application_json_script_count: result.application_json_scripts.length,
    code_element_count: result.code_elements.length,
    script_signal_count: result.script_profile_signals.length,
  }

  console.log("[EQUIP:OPS Sales:state-audit]", result)
  return result
}

function logLinkedInHydrationStateAudit(doc) {
  if (detectLinkedInPageKind(cleanPageUrl(window.location.href)) !== "profile") return null
  return auditLinkedInHydrationState(doc)
}

if (typeof window !== "undefined") {
  window.__equipifyGrowthExtract = extractVisiblePageMetadata
  window.__equipifyGrowthParseLinkedInHeadline = parseLinkedInHeadline
  window.__equipifyGrowthNormalizeVisibleText = normalizeVisibleText
  window.__equipifyGrowthRejectCompanyIfPersonName = rejectCompanyIfPersonName
  window.__equipifyGrowthResolveProfileCompanyExtraction = resolveProfileCompanyExtraction
  window.__equipifyGrowthFindProfileTopCard = findProfileTopCard
  window.__equipifyGrowthDiscoverProfileHeroBinding = discoverProfileHeroBinding
  window.__equipifyGrowthFindExperienceSection = findExperienceSection
  window.__equipifyGrowthDiscoverMainContentContainer = discoverMainContentContainer
  window.__equipifyGrowthDescribeElement = describeElementForAudit
  window.__equipifyGrowthResolveProfileTitleExtraction = resolveProfileTitleExtraction
  window.__equipifyGrowthSanitizeHeadlineAfterCompanySelection = sanitizeHeadlineAfterCompanySelection
  window.__equipifyGrowthParseStructuredProfileHeadline = parseStructuredProfileHeadline
  window.__equipifyGrowthIsValidHeadlineCandidate = isValidHeadlineCandidate
  window.__equipifyGrowthResolveProfileHeadlineSelection = resolveProfileHeadlineSelection
  window.__equipifyGrowthAuditHydrationState = () => auditLinkedInHydrationState(document)
  emitStartupDiagnostic()
}
