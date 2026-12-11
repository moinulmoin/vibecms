import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PublicPageChrome, SubscribeBlock } from './public-chrome'

describe('PublicPageChrome heading semantics', () => {
  it('uses the site name as the homepage h1 without changing the brand link', () => {
    const html = renderToStaticMarkup(
      <PublicPageChrome
        siteName="Example publication"
        tagline="Notes on reliable software"
        homeHref="/"
        presetId="minimal"
        homeHeading
      >
        <p>Latest posts</p>
      </PublicPageChrome>,
    )

    expect(html).toContain('<h1')
    expect(html).toContain('<a href="/"')
    expect(html).toContain('Example publication')
  })

  it('keeps the masthead out of the heading outline on article pages', () => {
    const html = renderToStaticMarkup(
      <PublicPageChrome
        siteName="Example publication"
        homeHref="/"
        allPostsHref="/"
        presetId="minimal"
        article
      >
        <article><h1>Article title</h1></article>
      </PublicPageChrome>,
    )

    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('<h1>Article title</h1>')
  })
})

describe('SubscribeBlock settings', () => {
  it('uses custom copy when newsletter settings are provided', () => {
    const html = renderToStaticMarkup(
      <SubscribeBlock
        siteSlug="example"
        variant="footer"
        settings={{
          enabled: true,
          heading: 'Stay in the loop',
          subtext: 'One note when something ships.',
          buttonLabel: 'Join list',
        }}
      />,
    )
    expect(html).toContain('Stay in the loop')
    expect(html).toContain('One note when something ships.')
    expect(html).toContain('Join list')
  })

  it('shows the SEO and AI search signup copy when the component has no custom copy', () => {
    const html = renderToStaticMarkup(<SubscribeBlock siteSlug="example" variant="footer" />)
    expect(html).toContain('SEO and AI search, in plain words')
    expect(html).toContain('One short email when Google or the AI tools change something that affects your site. Leave your email.')
  })

  it('replaces the stored onboarding defaults with the signup copy', () => {
    const html = renderToStaticMarkup(
      <SubscribeBlock
        siteSlug="example"
        variant="footer"
        settings={{
          enabled: true,
          heading: 'Get new posts by email',
          subtext: "Leave your email and you'll hear from us when new-post emails start.",
        }}
      />,
    )
    expect(html).not.toContain('Get new posts by email')
    expect(html).toContain('SEO and AI search, in plain words')
    expect(html).toContain('One short email when Google or the AI tools change something that affects your site. Leave your email.')
  })

  it('keeps the email box off public pages while sending is not live', () => {
    const html = renderToStaticMarkup(
      <PublicPageChrome
        siteName="Example publication"
        homeHref="/"
        presetId="minimal"
        subscribeVariant="footer"
        subscribeSiteSlug="example"
        subscribeSettings={{ enabled: true, heading: 'Stay in the loop' }}
      >
        <p>Latest posts</p>
      </PublicPageChrome>,
    )
    expect(html).not.toContain('vc-subscribe-form')
  })

  it('keeps a signup form the owner connected to an external service', () => {
    const html = renderToStaticMarkup(
      <PublicPageChrome
        siteName="Example publication"
        homeHref="/"
        presetId="minimal"
        subscribeVariant="footer"
        subscribeSiteSlug="example"
        subscribeSettings={{
          enabled: true,
          externalForm: { action: 'https://buttondown.com/api/emails/embed-subscribe/example', emailField: 'email' },
        }}
      >
        <p>Latest posts</p>
      </PublicPageChrome>,
    )
    expect(html).toContain('vc-subscribe-form')
  })

  it('omits the form when newsletter settings disable it', () => {
    const html = renderToStaticMarkup(
      <PublicPageChrome
        siteName="Example publication"
        homeHref="/"
        presetId="minimal"
        subscribeVariant="footer"
        subscribeSiteSlug="example"
        subscribeSettings={{ enabled: false }}
      >
        <p>Latest posts</p>
      </PublicPageChrome>,
    )
    expect(html).not.toContain('vc-subscribe-form')
  })
})

describe('PublicPageChrome site identity', () => {
  it('renders logo, safe navigation, and labelled SVG social links', () => {
    const html = renderToStaticMarkup(<PublicPageChrome
      siteName="A & B" logoUrl="/media-assets/logo"
      homeHref="/" allPostsHref="/" presetId="technical"
      navLinks={[{ label: '<About>', url: '/about' }, { label: 'External', url: 'https://example.com' }]}
      socialLinks={[{ kind: 'github', url: 'https://github.com/example' }, { kind: 'mastodon', url: 'https://mastodon.social/@example' }]}
    ><p>Posts</p></PublicPageChrome>);
    expect(html).toContain('src="/media-assets/logo"');
    expect(html).toContain('alt="A &amp; B"');
    expect(html).toContain('&lt;About&gt;');
    expect(html).not.toContain('<About>');
    expect(html).toMatch(/href="https:\/\/example.com" rel="noopener"/);
    expect(html).toContain('aria-label="GitHub"');
    expect(html).toContain('aria-label="Mastodon"');
    expect(html).toContain('rel="me noopener"');
    expect(html).toContain('<svg');
  });

  it('keeps Notebook navigation in the header for narrow pages, marked to hide beside the sidebar', () => {
    const html = renderToStaticMarkup(<PublicPageChrome
      siteName="Notes" homeHref="/" allPostsHref="/" presetId="technical"
      navLinks={[{ label: 'About', url: '/about' }]}
    ><p>Posts</p></PublicPageChrome>);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(header).toMatch(/<a href="\/about"[^>]*data-sidebar-dup=""/);
  });
});



describe('structural overrides', () => {
  it('uses site choices on the page chrome', () => {
    const html = renderToStaticMarkup(<PublicPageChrome siteName="Example" homeHref="/" presetId="minimal"
      theme={{ accent: null, font: null, mode: null, chrome: 'sidebar', index: 'grid', header: 'card' }}>
      <p>Posts</p>
    </PublicPageChrome>)
    expect(html).toContain('data-vc-chrome="sidebar"')
    expect(html).toContain('data-vc-index="grid"')
    expect(html).toContain('data-vc-header="card"')
  })
})
