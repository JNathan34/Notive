import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownToLine,
  Archive,
  BookOpen,
  BookMarked,
  Check,
  CircleHelp,
  Clipboard,
  Cloud,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Laptop,
  LockKeyhole,
  Maximize2,
  Menu,
  Monitor,
  Moon,
  Network,
  PanelTop,
  PenLine,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  Sun,
  WifiOff,
  X,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { brand } from '../../packages/ui/brand.ts'
import { releasePath, updateFile, type Release } from '../../packages/security/updates.ts'

const repo = 'https://github.com/JNathan34/Notive'
const source = repo + '/tree/main'
const media = '/welcome/media/'
const sample = media + 'Field-atlas.zip'
const destinations = {
  home: [
    '',
    'Notive · Local-first Markdown notes',
    'Write, organise and connect Markdown notes offline. Keep a local vault, open an existing archive or connect your own storage.',
  ],
  download: [
    'download',
    'Get Notive',
    'Get Notive for Windows x64, Windows ARM64 and Android, or open the web app in your browser.',
  ],
  help: [
    'help',
    'The Notive guide',
    'Create a vault, import a folder, link notes, use shortcuts, export a ZIP and recover your work.',
  ],
  storage: [
    'storage',
    'Choose your storage',
    'Understand what stays on your device, what goes to a server and which files the cloud connections can see.',
  ],
  self: [
    'self-host',
    'Run your own server',
    'Host Notive with Docker Compose. Set up the owner, add HTTPS, protect credentials and restore a backup.',
  ],
  privacy: [
    'privacy',
    'Privacy and security',
    'Read how Notive handles notes, sessions, provider access, backups and optional AI tools.',
  ],
  terms: [
    'terms',
    'Preview terms',
    'Proposed terms for the Notive preview. Pending owner and legal review.',
  ],
  support: [
    'support',
    'Help and support',
    'Find recovery steps for storage, sign-in and installation. Report a problem without sharing private files.',
  ],
} as const
type Section = keyof typeof destinations
const url = (name: Section) => '/welcome/' + (name === 'home' ? '' : destinations[name][0] + '/')
const activeLinks: [string, Section, string?][] = [
  ['Features', 'home', '#features'],
  ['Storage', 'storage'],
  ['Self-host', 'self'],
  ['Guide', 'help'],
  ['Download', 'download'],
]
function Wordmark() {
  return (
    <a className="wordmark" href={url('home')} aria-label="Notive home">
      <img width="38" height="38" className="light" src={media + 'mark-light.png'} alt="" />
      <img width="38" height="38" className="dark" src={media + 'mark-dark.png'} alt="" />
      {brand.name}
    </a>
  )
}
function Open({ short = false }: { short?: boolean }) {
  return (
    <a className={short ? 'cta compact' : 'cta'} href="/app/">
      {short ? 'Open app' : 'Open web app'}
      {short ? <ArrowUpRight /> : <ArrowRight />}
    </a>
  )
}
function Header({ page }: { page: Section }) {
  return (
    <header className="siteHead">
      <div className="wrap headInner">
        <Wordmark />
        <nav id="nav" aria-label="Main navigation">
          {activeLinks.map(([text, key, suffix]) => (
            <a
              key={key}
              aria-current={key === page && !suffix ? 'page' : undefined}
              href={url(key) + (suffix || '')}
            >
              {text}
            </a>
          ))}
          <a className="accountLink" hidden data-accounts={brand.hostedOrigin}>
            Sign in
          </a>
        </nav>
        <div className="headEnd">
          <button type="button" className="round theme" aria-label="Use dark theme">
            <Moon className="light" />
            <Sun className="dark" />
          </button>
          <Open short />
          <button
            type="button"
            className="round toggle"
            aria-controls="nav"
            aria-expanded="false"
            aria-label="Open navigation"
          >
            <Menu className="open" />
            <X className="close" />
          </button>
        </div>
      </div>
    </header>
  )
}
function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div className="footGrid">
          <div>
            <Wordmark />
            <p>
              Local-first Markdown notes.
              <br />
              Built for the files you keep.
            </p>
          </div>
          <nav aria-label="Product">
            <b>Product</b>
            <a href="/app/">Open app</a>
            <a href={url('download')}>Download</a>
            <a href={url('storage')}>Storage options</a>
            <a href={url('self')}>Self-host</a>
          </nav>
          <nav aria-label="Learn">
            <b>Learn</b>
            <a href={url('help')}>User guide</a>
            <a download href={sample}>
              Example vault <Download />
            </a>
            <a href={url('help') + '#restore'}>Backup &amp; recovery</a>
            <a href={url('support')}>Get help</a>
          </nav>
          <nav aria-label="Trust">
            <b>About</b>
            <a href={url('privacy')}>Privacy &amp; security</a>
            <a href={url('terms')}>Preview terms</a>
            <a href={url('support') + '#report'}>Report a problem</a>
            <a href={repo}>
              Private repository <ArrowUpRight />
            </a>
          </nav>
        </div>
        <div className="endline">
          <span>Notive · Web preview</span>
          <a href="#top">Back to top ↑</a>
        </div>
      </div>
    </footer>
  )
}
const shots = [
  [
    'reading',
    'Reader',
    BookOpen,
    'A wetland field note, its checklist, an outline and six incoming links.',
  ],
  [
    'writing',
    'Editor',
    PenLine,
    'A Markdown draft on migrating birds, with editing tools and a project file tree.',
  ],
  ['graph', 'Graph', Network, 'Connections between 48 notes, with the wetland survey highlighted.'],
  [
    'canvas',
    'Canvas',
    Workflow,
    'A visual plan for a field trip with cards for timing, equipment and follow-up work.',
  ],
  ['night', 'Dark mode', Moon, 'The same linked field note with the dark appearance selected.'],
] as const
function Gallery() {
  const [first, , , alt] = shots[0]
  return (
    <div className="showcase" id="tour" aria-label="Screenshots from the web app" role="region">
      <div className="horizon" aria-hidden="true" />
      <div className="shotPicker" role="group" aria-label="Choose a view">
        {shots.map(([file, title, Icon, description], i) => (
          <button
            key={file}
            data-shot={media + file + '.jpg'}
            data-caption={description}
            aria-pressed={i === 0}
          >
            <Icon />
            {title}
          </button>
        ))}
      </div>
      <figure>
        <button
          className="productFrame"
          type="button"
          aria-label="Enlarge current screenshot"
          data-zoom=""
        >
          <img width="1416" height="890" fetchPriority="high" src={media + first + '.jpg'} alt={alt} />
          <span>
            <Maximize2 />
          </span>
        </button>
        <figcaption aria-live="polite">{alt}</figcaption>
      </figure>
    </div>
  )
}
function Screenshot({ id, description }: { id: string; description: string }) {
  return (
    <button
      className="productFrame"
      type="button"
      aria-label={'Enlarge screenshot. ' + description}
      data-zoom=""
    >
      <img
        width={id === 'mobile' ? 390 : 1416}
        height={id === 'mobile' ? 844 : 890}
        loading="lazy"
        src={media + id + '.jpg'}
        alt={description}
      />
      <span>
        <Maximize2 />
      </span>
    </button>
  )
}
function Overline({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="overline">
      <Icon />
      {children}
    </span>
  )
}
function Next({ to, children }: { to: Section; children: ReactNode }) {
  return (
    <a className="link" href={url(to)}>
      {children}
      <ArrowRight />
    </a>
  )
}
function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div className="pitch">
            <h1>
              Your notes, <em>in your hands.</em>
            </h1>
            <p>
              Write offline, connect ideas and keep your work in Markdown. Start with a single note or
              bring a whole folder.
            </p>
            <div className="actions">
              <Open />
              <a className="cta subtle" href={url('download')}>
                <Download />
                Download Notive
              </a>
            </div>
            <small>No account needed for a local vault.</small>
          </div>
          <Gallery />
        </div>
      </section>
      <div id="features" className="wrap">
        <section className="featurePair">
          <div className="copy">
            <Overline icon={Search}>Find the thread</Overline>
            <h2>
              One idea leads
              <br />
              to <em>another.</em>
            </h2>
            <p>
              Turn a name into a link with double brackets. When you open that note, backlinks show you
              every place it came up.
            </p>
            <p>
              Search for a phrase across a project, narrow the results by tag or explore the connections
              on a graph.
            </p>
            <Next to="help">Take a quick tour</Next>
          </div>
          <div className="panel lilac">
            <Screenshot
              id="search"
              description="Searching across a field notebook for wetland observations"
            />
          </div>
        </section>
        <section className="featurePair reverse">
          <div className="copy">
            <Overline icon={WifiOff}>Out of office</Overline>
            <h2>
              Write where
              <br />
              there’s <em>no signal.</em>
            </h2>
            <p>
              Capture a thought on the train. Add a checklist by the water. Notes you save on your
              device stay available when the connection drops.
            </p>
            <p>
              Use a connected vault to send changes when you return online. Save online-only attachments
              before you leave.
            </p>
            <Next to="storage">Choose where your notes live</Next>
          </div>
          <div className="panel phone">
            <Screenshot
              id="mobile"
              description="The reader in a phone browser with the local save indicator and touch navigation"
            />
          </div>
        </section>
        <section className="featurePair">
          <div className="copy">
            <Overline icon={BookMarked}>Make a routine</Overline>
            <h2>
              From rough notes
              <br />
              to <em>next steps.</em>
            </h2>
            <p>
              Use a template for your weekly review. Turn a meeting note into a checklist, then see
              tasks from different projects together.
            </p>
            <p>
              When you’re ready to move on, export the Markdown, folders and attachments in a verified
              ZIP.
            </p>
            <a className="link" download href={sample}>
              Try the sample vault <ArrowDownToLine />
            </a>
          </div>
          <div className="panel sand">
            <Screenshot
              id="tasks"
              description="A task list collected from different field notes and project plans"
            />
          </div>
        </section>
      </div>
      <section className="editions">
        <div className="wrap">
          <Overline icon={HardDrive}>Your workspace</Overline>
          <h2>
            Start local. <em>Stay in control.</em>
          </h2>
          <div className="three">
            <div>
              <PanelTop />
              <h3>On this device</h3>
              <p>
                Open the browser app and create a vault. Install it for a separate window and offline
                launch in supported browsers.
              </p>
              <Next to="download">Installation options</Next>
            </div>
            <div>
              <Cloud />
              <h3>In your storage</h3>
              <p>
                Choose Google Drive, OneDrive or Dropbox in the app. Check which connections are
                available before moving your notes.
              </p>
              <Next to="storage">How access works</Next>
            </div>
            <div>
              <Server />
              <h3>On your server</h3>
              <p>
                Run the web app, sync service and backups together with Docker Compose on x64 or ARM64
                Linux.
              </p>
              <Next to="self">Set up a server</Next>
            </div>
          </div>
        </div>
      </section>
      <section className="wrap invitation">
        <h2>
          Start with <em>one note.</em>
        </h2>
        <p>Open a local vault in your browser. Bring your files whenever you’re ready.</p>
        <Open />
      </section>
    </>
  )
}

function Intro({
  icon,
  caption,
  title,
  children,
}: {
  icon: LucideIcon
  caption: string
  title: ReactNode
  children: ReactNode
}) {
  return (
    <div className="intro">
      <Overline icon={icon}>{caption}</Overline>
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  )
}
function Module({
  icon: Icon,
  title,
  id,
  children,
}: {
  icon: LucideIcon
  title: string
  id?: string
  children: ReactNode
}) {
  return (
    <section className="module" id={id}>
      <div className="badge">
        <Icon />
      </div>
      <div>
        <h2>{title}</h2>
        {children}
      </div>
    </section>
  )
}
function Label({ children }: { children: ReactNode }) {
  return <small className="label">{children}</small>
}
function Command({ children }: { children: string }) {
  return (
    <div className="command">
      <pre>
        <code>{children}</code>
      </pre>
      <button type="button" aria-label="Copy command">
        <Clipboard />
        <Check />
      </button>
    </div>
  )
}
function More({ to, text }: { to: Section; text: string }) {
  return (
    <section className="seeAlso">
      <h2>{text}</h2>
      <Next to={to}>{destinations[to][1]}</Next>
    </section>
  )
}
type DownloadProps = { downloads: Release[] }
function Installers({ downloads }: DownloadProps) {
  return (
    <>
      <div className="installers">
        {downloads.map((release) => {
          const { target, size } = release
          const android = target === 'android-review'
          const arm = target === 'windows-arm64'
          const Icon = android ? Smartphone : arm ? Laptop : Monitor
          const edition = android ? 'Android' : arm ? 'Windows ARM64' : 'Windows x64'
          const label = android ? 'APK' : arm ? 'ARM64' : 'x64'
          const file = updateFile(release)
          return (
            <section className="installer" key={target}>
              <div className="platform">
                <Icon />
                <h2>{edition}</h2>
              </div>
              <p>
                {android
                  ? 'Phones and tablets'
                  : arm
                    ? 'Snapdragon and other Arm PCs'
                    : 'Most Intel and AMD PCs'}
              </p>
              <small id={target}>
                {android ? 'APK · Test signing key' : 'EXE · Unsigned'} ·{' '}
                {(size / 1_000_000).toFixed(1)} MB
              </small>
              <a
                className="cta"
                href={new URL(releasePath(release)).pathname}
                download={file}
                aria-label={'Download ' + label + ' for ' + (android ? 'Android' : 'Windows')}
                aria-describedby={target}
              >
                <ArrowDownToLine />
                Download {label}
              </a>
            </section>
          )
        })}
      </div>
      <details className="hashes">
        <summary>Verify your download</summary>
        <p>
          Compare the SHA-256 checksum of your file with the matching value below. If it differs, delete
          the download and try again. Keep your device’s security protections on.
        </p>
        <dl>
          {downloads.map((release) => (
            <div key={release.target}>
              <dt>{updateFile(release)}</dt>
              <dd>
                <code>{release.sha256}</code>
              </dd>
            </div>
          ))}
        </dl>
        <a className="link" href="/updates/v1/SHA256SUMS.txt" download="SHA256SUMS.txt">
          <Download /> Download checksums
        </a>
      </details>
    </>
  )
}
function DownloadPage({ downloads }: DownloadProps) {
  const current = downloads[0]
  return (
    <div className="inner wrap downloads">
      <Intro
        icon={Download}
        caption={
          current ? `Public test builds · v${current.version} · Build ${current.build}` : 'Get Notive'
        }
        title={
          <>
            Download <em>Notive.</em>
          </>
        }
      >
        {current
          ? 'Choose a test build for your device. Start with sample notes and keep a backup of your vault.'
          : 'Open Notive in your browser. This copy of the site does not include desktop or Android installers.'}
      </Intro>
      {current && <Installers downloads={downloads} />}
      <div className="document">
        <section className="browserOption" id="browser">
          <div>
            <h2>Prefer the browser?</h2>
            <p>
              Write locally without an account. Wait for <b>Ready offline</b> before disconnecting.
            </p>
          </div>
          <Open />
        </section>
        <Module icon={Monitor} title="Which Windows version?" id="windows">
          <p>
            Open <b>Settings → System → About</b> and look for <b>System type</b>. Choose
            <b> x64</b> for an x64-based processor or <b>ARM64</b> for an ARM-based processor. There’s
            no 32-bit build.
          </p>
          <p>
            Both test installers are unsigned. Windows may display an unknown publisher warning. If
            you’re unsure about the file, use the web app. Keep Windows security enabled.
          </p>
          <p>
            Run the matching installer, then open Notive from Start. The app uses Microsoft Edge
            WebView2. We’ve tested Windows 11 x64. The ARM64 installer has been checked for the correct
            architecture and still needs testing on an Arm PC.
          </p>
        </Module>
        <Module icon={Smartphone} title="Installing the Android APK" id="android">
          <p>
            Use Android 8 or newer with Android System WebView 120 or newer. On a Samsung Galaxy, open{' '}
            <b>My Files → Downloads</b>. On a Google Pixel, open <b>Files → Downloads</b>. Tap the APK
            and follow Android’s prompts if your device policy allows it.
          </p>
          <p>
            Look for <b>Notive Review</b> in your apps. This test build uses a test signing key and has
            debugging enabled. Keep Play Protect on and use sample files. We’ve tested offline editing
            on an Android 16 emulator. Physical Galaxy and Pixel checks are still pending.
          </p>
        </Module>
        <Module icon={Archive} title="Before any update">
          <p>
            Export each vault and keep the ZIP outside the app. Check that you can restore it as a
            separate copy. The browser, Windows and Android each have their own local storage.
          </p>
          <p>
            Choose <b>Updates</b> on the welcome screen or <b>Settings → Check for updates</b> in a
            vault. Use the same Windows architecture or Android signing identity. If Android rejects the
            update, keep the original installation and your backup.
          </p>
          <p>
            To install the web app, use your browser’s install option when available. For a web update,
            save your work, close all Notive tabs and windows, then reopen the same address in the same
            browser profile.
          </p>
        </Module>
        <More to="help" text="Opening your first vault?" />
      </div>
    </div>
  )
}
function Guide() {
  return (
    <div className="inner wrap">
      <Intro
        icon={BookOpen}
        caption="User guide"
        title={
          <>
            Make a <em>first connection.</em>
          </>
        }
      >
        A vault is a collection of Markdown files and attachments. Try one with a few sample notes, then
        bring your own files when you’re comfortable.
      </Intro>
      <div className="document">
        <Module icon={FolderOpen} title="Create or import a vault">
          <p>
            Choose <b>Create a local vault</b> for an empty workspace. Keep the getting started note for
            examples. To bring existing work, use <b>Import an existing vault</b>. On Android, zip the
            folder first so note paths and attachments stay together.
          </p>
          <p>
            Import makes a separate copy. Review skipped items before continuing. Plugin code stays out
            of the vault. Selecting a folder for <em>sync</em> instead makes that folder primary storage
            and allows writes after review.
          </p>
          <a className="link" href={sample} download>
            <Download /> Download the Field atlas sample ZIP
          </a>
          <p>
            Choose that ZIP in the import window and open <b>Wetland survey</b>. Try the link to October
            log, then open Note details to find the way back.
          </p>
        </Module>
        <Module icon={PenLine} title="Write and link notes">
          <p>
            Use the plus button for a new note. <b>Edit</b> formats Markdown as you type. <b>Source</b>{' '}
            shows the underlying text. <b>Read</b> displays the finished page.
          </p>
          <p>
            Type <code>[[Project plan]]</code> for a note link, <code>#research</code> for a tag and{' '}
            <code>- [ ] Check measurements</code> for a task. Use the paperclip to add a file. Review
            links when moving or renaming notes.
          </p>
          <p>
            Open <b>Tasks</b> to see checklists together. Choose <b>Calendar</b> for daily notes. Use{' '}
            <b>Settings → Templates</b> to make your own recurring layout. On a phone, open <b>More</b>{' '}
            for these views.
          </p>
        </Module>
        <Module icon={Network} title="Find the right page">
          <p>
            Search a phrase, try <code>tag:wetlands</code> or narrow the result with{' '}
            <code>file:"Wetland survey"</code>. Open Graph to see connections and choose a node to read
            the note. Use Canvas to arrange cards and draw links between them.
          </p>
          <p>
            On Windows and desktop browsers, use these shortcuts when the editor has focus. Some browser
            and operating system combinations reserve shortcuts.
          </p>
          <dl className="shortcuts">
            {[
              ['Ctrl + K', 'Open commands'],
              ['Ctrl + Shift + N', 'New note'],
              ['Ctrl + Shift + F', 'Search the vault'],
              ['Ctrl + Enter', 'Switch between editing and reading'],
              ['Ctrl + S', 'Save on this device'],
              ['Esc', 'Close a dialog or leave focus mode'],
            ].map(([keys, action]) => (
              <div key={action}>
                <dt>
                  <kbd>{keys}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </Module>
        <Module icon={Archive} title="Back up and restore" id="restore">
          <p>
            Choose <b>Export vault</b> in the status bar, Settings or the phone’s More menu. First save
            online-only attachments for offline use. Notive verifies the archive before offering it for
            saving. Choose a separate device or storage location.
          </p>
          <p>
            The ZIP includes active files and portable settings. It excludes passwords, provider
            credentials, local revision history and trash. Treat the archive like your original notes.
            Anyone who can read the archive can open the files.
          </p>
          <p>
            Use <b>Vaults → Add or import a vault → Import an existing vault</b>. Select the exported
            ZIP, check the file totals and choose a new name. Verify a few links and attachments before
            removing any old copies.
          </p>
        </Module>
        <Module icon={ShieldCheck} title="Review changes and conflicts">
          <p>
            When another device changes the same note, open <b>Sync activity</b>. Compare both versions
            and keep the parts you want. Save a copy of both before resolving if you’re unsure. Check{' '}
            <b>Version history</b> and <b>Trash</b> for local recovery.
          </p>
          <p>
            To move a connected vault, copy into a new empty destination. Compare the files and activate
            only after verification. Keep your original available for recovery.
          </p>
        </Module>
        <More to="support" text="Stuck on a step?" />
      </div>
    </div>
  )
}

function Storage() {
  return (
    <div className="inner wrap">
      <Intro
        icon={HardDrive}
        caption="Storage options"
        title={
          <>
            One vault, <em>one home.</em>
          </>
        }
      >
        Pick a primary location for each vault. A connected device keeps a working copy so you can keep
        writing offline.
      </Intro>
      <div className="document">
        <Module icon={Laptop} title="Keep it on this device">
          <p>
            A local vault stays in this browser profile or app. No account is required. A different
            browser, address or device will have its own library. Private browsing, storage pressure,
            clearing site data or removing the app can erase local files.
          </p>
          <p>
            Allow persistent storage when offered and keep a separate ZIP backup. To work with a folder
            on Windows, grant access only to a dedicated notes folder and review its contents first.
            Browsers vary in their support for folder permissions.
          </p>
        </Module>
        <Module icon={LockKeyhole} title="Your Notive account" id="account">
          <p>
            Where accounts are enabled, open the app and choose <strong>Account</strong> or go to
            Settings → Notive account. Choose Create an account, enter a display name and follow your
            device’s passkey prompt. On Windows or Android, confirm the code shown in your own app.
          </p>
          <p>
            In Passkeys and recovery, add a backup passkey or generate a recovery code and save it in a
            password manager. Using the code replaces your passkeys and signs out your other devices. If
            you lose every way to sign in, local files can still be exported from the original device.
          </p>
          <p>
            Signing in does not move your notes. To work across devices, connect storage separately or
            use an exported ZIP. Signing out leaves the local working copy on this device.
          </p>
          <Next to="privacy">How your account works</Next>
        </Module>
        <Module icon={Cloud} title="Connect your own storage" id="providers">
          <Label>Optional cloud sync</Label>
          <p>
            On the web, open <strong>Account</strong> and choose a provider under{' '}
            <strong>Sign in with storage</strong>. You can also choose a provider marked{' '}
            <strong>Connect</strong> on the welcome screen. Review the permissions before continuing.
          </p>
          <p>
            Your first connection creates a Notive account. To add storage to an existing account, sign
            in to that account first. Each linked provider can sign you back in. If you see{' '}
            <strong>Sign-in off</strong>, choose the provider and select <strong>Check again</strong> to
            refresh its status.
          </p>
          <p>
            Sign in on the provider’s own page. Choose an existing app vault or create a new one. To
            bring local notes across, open the original vault and choose{' '}
            <strong>Copy to another storage location</strong> in Sync activity. Let sync finish before
            opening the same vault on your next device. Hosted connections accept files up to 16 MiB
            each.
          </p>
          <h3>Google Drive</h3>
          <p>
            Notive can work with files it creates or has been granted access to individually. Files
            another app adds to a Drive folder can be invisible. To bring an existing folder, download
            it as a ZIP, import it locally and copy it into a fresh vault. If the status says{' '}
            <strong>Review required</strong>, open Sync activity and check each proposed change before
            approving it.
          </p>
          <h3>Microsoft OneDrive</h3>
          <p>
            Access is limited to the application folder. We’ve tested personal OneDrive accounts. Choose{' '}
            <strong>Use another account</strong> on Microsoft’s screen if the right account isn’t
            listed. Microsoft may show Notive’s publisher as unverified.
          </p>
          <p>
            If Microsoft shows <strong>Need admin approval</strong>, your work or school account cannot
            connect until your organisation approves Notive. Ask your IT team to review access to the
            Notive app folder and offline access for sync. Leave your work files in approved storage
            while you wait.
          </p>
          <h3>Dropbox</h3>
          <p>
            Dropbox limits file access to Apps → Notive. It may show a small-user warning during this
            preview and limits how many people can connect. If access is restricted, keep working
            locally and export a ZIP backup.
          </p>
          <p>
            Provider connections need a server configured by the operator. Users never need developer
            keys. The server handles file contents during transfer. A storage provider can also read the
            files you put there.
          </p>
          <Next to="privacy">Read about your data</Next>
        </Module>
        <Module icon={Server} title="Use a private server">
          <p>
            Choose <b>Self-hosted server</b> and enter the HTTPS address your operator gave you. On a
            native device, sign in through the system browser. Confirm the request only if you started
            it yourself and the codes match. Return to Notive to finish.
          </p>
          <p>
            Server vaults keep their files and history on that server. Its operator controls access,
            keys, backup retention and availability.
          </p>
          <Next to="self">Set up your own server</Next>
        </Module>
        <Module icon={WifiOff} title="Work offline and reconnect">
          <p>
            Save any online-only attachments you’ll need before leaving the network. Reopen the app and
            check a note and an attachment. Keep the app open when you reconnect so it can finish
            transfers, especially on Android.
          </p>
          <p>
            Review sync activity for conflicts, low storage or expired access. Reconnect the original
            account. If a remote folder is missing, pause and find it before you make changes.
          </p>
          <p>
            To switch locations, copy into a fresh destination and verify the copy before activating it.
            Keep the old one. Removing an account connection can also stop backup jobs. Remove app
            access in the provider’s account settings if you want to revoke consent there.
          </p>
        </Module>
        <More to="help" text="Ready to make a backup?" />
      </div>
    </div>
  )
}
function Hosting() {
  return (
    <div className="inner wrap">
      <Intro
        icon={Server}
        caption="Self-hosting"
        title={
          <>
            A workspace on <em>your server.</em>
          </>
        }
      >
        Run the site, web app and sync service together. Keep files, database, keys and backups on
        separate persistent volumes.
      </Intro>
      <div className="document">
        <Module icon={HardDrive} title="Start on a trusted host">
          <Label>Linux x64 and ARM64 · tested in CI</Label>
          <p>
            Use a fresh copy of the private repository, Docker with the Compose plugin and a local disk
            for SQLite. Check for existing projects, volumes and port conflicts first. Run these
            commands from the repository root.
          </p>
          <Command>
            {'docker compose config --quiet\ndocker compose up -d --build --wait\ndocker compose ps'}
          </Command>
          <p>
            The default service listens on this host’s loopback interface. Open{' '}
            <code>http://localhost:4180/app/</code> on the host. This site is under{' '}
            <code>/welcome/</code>. Leave the service private while setting up the owner.
          </p>
          <a className="link" href={source + '/docs/HOSTING.md'}>
            Full operator guide and ZimaOS setup <ArrowUpRight />
          </a>
        </Module>
        <Module icon={LockKeyhole} title="Create the owner account">
          <p>
            Read the one-time setup key in a private terminal. Never paste it into a chat, support
            ticket or public log.
          </p>
          <Command>docker compose exec -T vault cat /data/config/setup.key</Command>
          <p>
            Choose <b>Self-hosted server</b>, enter the server address and set up the owner using that
            key and a unique password. Sign in again from a second browser profile and verify a test
            note. Only the first owner uses the setup key.
          </p>
        </Module>
        <Module icon={ShieldCheck} title="Enable HTTPS before remote access">
          <p>
            Put a trusted HTTPS reverse proxy in front of the server. Set <code>PUBLIC_ORIGIN</code> to
            the exact browser origin, including any nonstandard port, with no trailing slash. Recreate
            the service and verify <code>/livez</code> and <code>/readyz</code>. Keep the backend port
            private.
          </p>
          <p>
            Leave hosted enrolment off for a private server. To offer a cloud option, register it once
            with the provider and keep its secret on the server. Protect the token encryption key
            separately from the database.
          </p>
          <a className="link" href={source + '/docs/CLOUD.md'}>
            Provider registration guide <ArrowUpRight />
          </a>
        </Module>
        <Module icon={Archive} title="Test your recovery plan">
          <p>
            Back up all four volumes together while the service is stopped. Keep an encrypted copy on
            another device. Restore into a separate empty project and verify files, attachments and
            access before upgrading. Keep the previous image and the matching pre-upgrade backup
            together.
          </p>
          <p>
            Review access and backup health regularly. Do not use <code>docker compose down -v</code> on
            a live project. It removes named volumes.
          </p>
        </Module>
        <More to="support" text="Need a hand with setup?" />
      </div>
    </div>
  )
}
function Privacy() {
  return (
    <div className="inner wrap">
      <Intro
        icon={LockKeyhole}
        caption="Privacy and security"
        title={
          <>
            What happens to <em>your files?</em>
          </>
        }
      >
        This draft describes the web preview and private app builds. Operator contact and retention
        details still need owner and legal review. Use sample files while testing.
      </Intro>
      <div className="document">
        <Module icon={Laptop} title="On this device">
          <p>
            Local vaults use this app’s or browser’s storage. Notes, attachments, indexes, settings and
            recovery copies can remain on the device. Opening the website sends web requests to its
            host. Cloudflare serves the hosted preview and processes network details such as IP
            addresses and request paths. Creating a local vault does not upload your notes.
          </p>
          <p>
            The site serves its own fonts, artwork and screenshots. It can save a display preference in
            the browser. The installed web app caches its own interface for offline use. Exported ZIPs
            contain readable files. Protect your account, device and backups accordingly.
          </p>
        </Module>
        <Module icon={LockKeyhole} title="Optional Notive accounts" id="accounts">
          <p>
            A passkey account uses a display name and an identifier. Cloudflare stores these for the
            hosted service alongside the public part of each passkey, its identifier, creation and use
            times, security counters and a digest of any recovery code. Your device or passkey manager
            handles the private key, PIN and biometric checks.
          </p>
          <p>
            Sign-in requests expire after five minutes and device approvals after ten. A signed-in
            session lasts up to twelve hours. Browser sessions use a secure cookie. Sign out everywhere
            to end active sessions. This does not remove local vaults. Use a private device profile.
          </p>
          <p>
            To delete a hosted account, sign in again in your browser, open Account and choose Delete
            account within five minutes. This removes the active profile, passkeys, recovery code,
            sessions and associated provider connections. Remove the matching saved passkeys from your
            passkey manager separately. Ask the operator about backups and retention.
          </p>
        </Module>
        <Module icon={Cloud} title="When you connect a service">
          <p>
            A linked provider can sign you in to your Notive account. The server processes account
            identifiers, sessions, access records and the contents of files it transfers. A server vault
            stores files, history and backups there. External storage providers keep the files in their
            own systems. Notive does not offer end-to-end encryption.
          </p>
          <p>
            The server encrypts saved provider credentials using a server-held key. Large uploads can
            use temporary encrypted staging with a one-hour expiry. Ordinary browser sign-in uses a
            session cookie. The native apps keep the server session in protected operating system
            storage. Sign out on shared devices.
          </p>
          <p>
            Disconnecting storage does not automatically delete files. Removing the last hosted sign-in
            can leave an account fingerprint for recovery. Use Account to request the available deletion
            options. Ask the operator about retained backups and remove provider consent separately.
          </p>
        </Module>
        <Module icon={Cloud} title="Google Drive access" id="drive">
          <p>
            If you connect Google Drive, Notive requests access to the files it creates and files you
            have granted it access to. Notive uses your Drive identifier to recognise your account and
            keep its connections separate. It reads file names, contents, revisions and change
            information to sync the vault, and reads storage information to warn about insufficient
            space.
          </p>
          <p>
            Your browser and the service you choose process those files to open your vault, save changes
            and flag conflicting edits. The hosted service runs on Cloudflare. It stores the connection
            and encrypted credentials until you remove them. This integration does not sell Google user
            data or use it for advertising or training AI models.
          </p>
          <p>
            In Account, disconnect the provider to remove the connection across devices. You can also
            revoke access in your Google Account. Delete any remaining files separately in Drive and on
            devices where you kept local copies.
          </p>
        </Module>
        <Module icon={Workflow} title="Optional AI connections">
          <p>
            An operator can enable a separate connection for an AI client. Review the allowed vault,
            paths and tools first. Information returned by a permitted read can leave your device for
            that client’s service. Read its data policy before granting access.
          </p>
          <p>
            Some grants allow immediate changes. For actions requiring approval, review the exact change
            in the owner’s approval flow. Text inside a note or a chat cannot grant approval. Inspect
            the audit history and undo option after a change.
          </p>
        </Module>
        <Module icon={ShieldCheck} title="Keep your account safe">
          <p>
            Check the address before signing in. Approve only requests you started. Never send a setup
            key, pairing link, access token, private vault or unedited diagnostic log to support.
          </p>
          <Next to="support">Report a concern privately</Next>
        </Module>
      </div>
    </div>
  )
}
function Terms() {
  return (
    <div className="inner wrap">
      <Intro
        icon={FileText}
        caption="Preview terms"
        title={
          <>
            Before you <em>begin.</em>
          </>
        }
      >
        Draft for owner and legal review. The operator, applicable terms, support contact and release
        licence still need to be confirmed.
      </Intro>
      <div className="document">
        <Module icon={BookOpen} title="Testing this preview">
          <p>
            Use an isolated workspace and files you have permission to use. Keep an independent backup.
            Test packages may change between builds and some features need a configured service.
          </p>
          <p>
            Keep private builds, test access and repository materials within the invited review group.
            The owner has not selected a permanent software licence. Third-party components keep their
            own licences.
          </p>
        </Module>
        <Module icon={Cloud} title="Accounts and connected services">
          <p>
            You can use a local vault without signing in. When connecting an account, check the
            provider’s terms, storage limits and access policies. Use only accounts you are authorised
            to connect. A private server may have its own rules.
          </p>
          <p>
            Ask your operator about retention and backups. Keep sensitive and irreplaceable information
            out of this preview.
          </p>
        </Module>
        <More to="privacy" text="Check where your data goes" />
      </div>
    </div>
  )
}
function Support() {
  return (
    <div className="inner wrap">
      <Intro
        icon={CircleHelp}
        caption="Support"
        title={
          <>
            Let’s get you <em>back to writing.</em>
          </>
        }
      >
        Save a separate copy of your work first. Avoid clearing app data, reinstalling or reconnecting a
        different account while investigating a problem.
      </Intro>
      <div className="document">
        <Module icon={Archive} title="I can’t see my notes">
          <p>
            Check the vault switcher. Return to the same browser profile, exact server address or
            installed app you used earlier. Look in Trash and Version history. Import your latest ZIP
            into a separate vault to check its contents.
          </p>
          <Next to="help">Follow the recovery guide</Next>
        </Module>
        <Module icon={WifiOff} title="Sync is paused">
          <p>
            Open Sync activity. Check your connection, free space and account. Sign back in with the
            original account when asked. Keep the app in the foreground while it catches up.
          </p>
          <p>
            If the server or remote folder is missing, keep your local copy and contact the operator. If
            the app needs an update, export your work, close all instances and reopen the updated
            version.
          </p>
          <Next to="storage">Check storage access</Next>
        </Module>
        <Module icon={Download} title="I can’t install the app">
          <p>
            Use the web app in a regular browser tab. An install option depends on browser support,
            secure access and device policy. Check your Windows processor type or Android version before
            installing a test build. Keep your device’s security protections enabled.
          </p>
          <Next to="download">Check installation options</Next>
        </Module>
        <Module icon={CircleHelp} title="Report a problem" id="report">
          <p>
            Contact the person who sent your review invitation or your server administrator. Include the
            build, operating system, browser, steps to reproduce with made-up notes and what you
            expected to happen. Avoid names, real note contents, credentials and private addresses.
          </p>
          <p>
            Invited contributors can file a private repository issue for ordinary bugs. For a security
            concern, contact the owner privately through your invitation channel. Keep details out of
            issue reports.
          </p>
          <div className="links">
            <a className="link" href={repo + '/issues/new/choose'}>
              Report a bug <ArrowUpRight />
            </a>
            <a className="link" href={source + '/SECURITY.md'}>
              Security reporting <ArrowUpRight />
            </a>
          </div>
        </Module>
      </div>
    </div>
  )
}
const pages = {
  home: Home,
  download: DownloadPage,
  help: Guide,
  storage: Storage,
  self: Hosting,
  privacy: Privacy,
  terms: Terms,
  support: Support,
}
export function generate(downloads: Release[] = []) {
  return (Object.keys(pages) as Section[]).map((key) => {
    const Content = pages[key]
    const [path, title, description] = destinations[key]
    const name = key === 'home' ? title : title + ' · ' + brand.name
    const document = (
      <html lang="en-GB">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{name}</title>
          <meta name="description" content={description} />
          <meta name="theme-color" content={brand.canvas} />
          <meta name="color-scheme" content="light dark" />
          <meta name="robots" content="noindex, nofollow" />
          <link rel="icon" href={media + 'favicon.ico'} />
          <link rel="icon" href={media + 'favicon-dark.ico'} media="(prefers-color-scheme:dark)" />
          <link rel="stylesheet" href="/welcome/site.css" />
          <script src="/welcome/site.js"></script>
        </head>
        <body id="top">
          <a href="#main" className="skip">
            Skip to content
          </a>
          <Header page={key} />
          <main id="main">
            <Content downloads={downloads} />
          </main>
          <Footer />
          {key === 'home' && (
            <dialog id="viewer" aria-label="Enlarged screenshot">
              <button type="button" className="round" aria-label="Close screenshot">
                <X />
              </button>
              <img alt="" />
            </dialog>
          )}
        </body>
      </html>
    )
    return { path, html: '<!doctype html>\n' + renderToStaticMarkup(document) + '\n' }
  })
}
