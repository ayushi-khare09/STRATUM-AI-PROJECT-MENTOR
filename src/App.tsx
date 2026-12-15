import { useEffect, useState, Suspense, lazy } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { BookOpenText, CalendarDays, FileCheck2, FolderKanban, LayoutDashboard, Map, MessageCircle, Network, PanelLeftClose, PanelLeftOpen, Plus, Printer, Settings as SettingsIcon, Sparkles, UserRound, Users } from 'lucide-react'
import { RequireAuth, RequireFaculty, useAuth } from './auth/AuthContext'
import { Brand, PageLoading } from './components/ui'
import { UserMenu } from './components/UserMenu'
import { ThemeMenu, ThemeToggle } from './components/ThemeMenu'
import { SiteFooter } from './components/SiteFooter'
import { api } from './services/api'
import type { StudentProfile } from './types/models'
import Home from './pages/Home'
import Onboarding from './pages/Onboarding'
const CreateProject = lazy(() => import('./pages/CreateProject'))
const Projects = lazy(() => import('./pages/Projects'))
const ProjectRun = lazy(() => import('./pages/ProjectRun'))
const Mentor = lazy(() => import('./pages/Mentor'))
const Documentation = lazy(() => import('./pages/Documentation'))
const Workspace = lazy(() => import('./pages/Workspace'))
const Settings = lazy(() => import('./pages/Settings'))
const FacultyDashboard = lazy(() => import('./pages/FacultyDashboard'))
const FacultyProject = lazy(() => import('./pages/FacultyProject'))
import { ForgotPassword, Register, ResetPassword, SignIn } from './pages/Auth'
import { InspirationModal } from './components/InspirationModal'

const pageTitle = (pathname: string) =>
  pathname === '/sign-in' ? 'Sign in · Stratum'
    : pathname === '/reset-password' ? 'Reset password · Stratum'
    : pathname === '/forgot-password' ? 'Forgot password · Stratum'
    : pathname === '/register' ? 'Create account · Stratum'
    : pathname === '/onboarding' ? 'Your profile · Stratum'
    : pathname === '/settings' ? 'Settings · Stratum'
    : pathname === '/create' ? 'Share your idea · Stratum'
      : pathname === '/projects' ? 'My projects · Stratum'
        : pathname === '/mentor' ? 'AI Mentor · Stratum'
          : pathname === '/documentation' ? 'Documentation & Reports · Stratum'
            : pathname === '/workspace' ? 'Visualize & Explore · Stratum'
        : pathname.startsWith('/projects/') ? 'Project · Stratum'
          : pathname === '/faculty' ? 'Faculty dashboard · Stratum'
            : pathname.startsWith('/faculty/') ? 'Student project · Stratum'
          : 'Stratum — Academic Project Mentor'

/** Scrolls to the top on page change, or to the #section in the URL once it has rendered. */
function useScrollManager() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    document.title = pageTitle(pathname)
    if (!hash) { window.scrollTo({ top: 0 }); return }
    let frame = 0, tries = 0
    const find = () => {
      const target = document.getElementById(hash.slice(1))
      if (target) target.scrollIntoView({ behavior: 'smooth' })
      else if (tries++ < 60) frame = requestAnimationFrame(find)
    }
    find()
    return () => cancelAnimationFrame(frame)
  }, [pathname, hash])
}

function App() {
  const location = useLocation()
  const { user } = useAuth()
  const [profile, setProfile] = useState<StudentProfile | null>(() => api.getProfile())
  const isLanding = location.pathname === '/' && !user
  const isFaculty = user?.role === 'faculty'
  const isStudentShell = Boolean(user && !['/sign-in', '/register', '/forgot-password', '/reset-password'].includes(location.pathname))
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  // Each account has its own profile: reload it whenever someone signs in or out.
  useEffect(() => {
    let cancelled=false
    setProfile(api.getProfile())
    if(user && user.role !== 'faculty') api.loadProfile().then(value=>{if(!cancelled)setProfile(value)}).catch(()=>{})
    return ()=>{cancelled=true}
  }, [user?.id])
  useScrollManager()


  return (
    <div className={`app-shell${isStudentShell ? ` student-app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}` : ''}`} id="top">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="navbar">
        <div className="nav-inner">
          <Brand />
          <nav aria-label="Main" className="nav-bar">
            {!user && <>
              <Link className="nav-link nav-section" to="/#try-it">Try it</Link>
              <Link className="nav-link nav-section" to="/#how-it-works">How it works</Link>
              <Link className="nav-link nav-section" to="/#features">Features</Link>
              <Link className="nav-link nav-section" to="/#faq">FAQ</Link>
            </>}
            {user ? <>
              {!isFaculty && <Link className="button button-small button-light nav-create" to="/create"><Plus size={14} /> New idea</Link>}
              <ThemeToggle />
              <UserMenu />
            </> : <>
              <NavLink className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'} to="/sign-in">Sign in</NavLink>
              <Link className="button button-small button-light" to="/register">Get started</Link>
              <ThemeMenu />
            </>}
          </nav>
        </div>
      </header>

      {isStudentShell && (isFaculty
        ? <FacultySidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(value => !value)} />
        : <StudentSidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(value => !value)} />)}

      <AnimatePresence mode="wait">
        <motion.main id="main" tabIndex={-1} key={location.pathname} className={isLanding ? 'page landing-page' : 'page section-wrap'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .15 }}>
          <Suspense fallback={<PageLoading message="Loading page…" />}>
            <Routes location={location}>
              <Route path="/" element={isFaculty ? <Navigate to="/faculty" replace /> : <Home profile={profile} />} />
              <Route path="/faculty" element={<RequireFaculty><FacultyDashboard /></RequireFaculty>} />
              <Route path="/faculty/projects/:projectId" element={<RequireFaculty><FacultyProject /></RequireFaculty>} />
              <Route path="/register" element={<Register />} />
              <Route path="/sign-in" element={<SignIn />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/onboarding" element={<RequireAuth><Onboarding profile={profile} onSaved={setProfile} /></RequireAuth>} />
              <Route path="/create" element={<RequireAuth><CreateProject profile={profile} /></RequireAuth>} />
              <Route path="/projects" element={<RequireAuth><Projects /></RequireAuth>} />
              <Route path="/mentor" element={<RequireAuth><Mentor /></RequireAuth>} />
              <Route path="/documentation" element={<RequireAuth><Documentation /></RequireAuth>} />
              <Route path="/workspace" element={<RequireAuth><Workspace /></RequireAuth>} />
              <Route path="/settings" element={<RequireAuth><Settings profile={profile} onProfileSaved={setProfile} /></RequireAuth>} />
              <Route path="/projects/:projectId" element={<RequireAuth><ProjectRun /></RequireAuth>} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </motion.main>
      </AnimatePresence>
      <SiteFooter />
      {!isFaculty && user && <InspirationModal studentName={user.name} />}
    </div>
  )
}

function StudentSidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const location = useLocation()
  const primary = [
    { to: '/', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, end: true },
    { to: '/projects', label: 'My projects', short: 'Projects', icon: FolderKanban },
    { to: '/mentor', label: 'AI mentor', short: 'Mentor', icon: MessageCircle },
    { to: '/documentation', label: 'Documentation', short: 'Reports', icon: BookOpenText },
    { to: '/workspace?tab=visualize', section: 'visualize', label: 'Visualize & Explore', short: 'Visualize', icon: Network },
    { to: '/workspace?tab=learn', section: 'learn', label: 'Learn & Explore', short: 'Learn', icon: Map },
    { to: '/onboarding', label: 'Profile', short: 'Profile', icon: UserRound },
    // On a phone the bottom bar has room for five; Settings is in the account menu there.
    { to: '/settings', label: 'Settings', short: 'Settings', icon: SettingsIcon, wideOnly: true },
  ]
  return <aside className="student-sidebar" data-collapsed={collapsed} aria-label="Student workspace">
    <button className="sidebar-label" type="button" aria-expanded={!collapsed} onClick={onToggle} title={collapsed ? 'Expand workspace menu' : 'Collapse workspace menu'}>
      <span className="sidebar-label-full">WORKSPACE</span><span className="sidebar-label-short">WORK</span>
      {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
    </button>
    <nav aria-label="Student workspace navigation" className="sidebar-links">
      {primary.map(item => <NavLink key={item.to} to={item.to} end={item.end} title={collapsed ? item.label : undefined} className={({ isActive }) => {
        const selectedTab = new URLSearchParams(location.search).get('tab') ?? 'visualize'
        const section = 'section' in item ? item.section : undefined
        const sectionActive = section ? location.pathname === '/workspace' && selectedTab === section : isActive
        return `sidebar-link${sectionActive ? ' active' : ''}${item.wideOnly ? ' wide-only' : ''}`
      }}><item.icon size={17} /><span className="sidebar-full">{item.label}</span><span className="sidebar-short" aria-hidden="true">{item.short}</span></NavLink>)}
    </nav>
    <Link className="sidebar-cta" to="/create" title={collapsed ? 'New idea' : undefined}><Plus size={16} /><span>New idea</span></Link>
  </aside>
}

/** Faculty only monitor projects, so their menu has the dashboard alone. */
function FacultySidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const items = [
    { tab: 'overview', label: 'Overview', short: 'Home', icon: LayoutDashboard },
    { tab: 'students', label: 'Students', short: 'Students', icon: Users },
    { tab: 'projects', label: 'Project monitoring', short: 'Projects', icon: FolderKanban },
    { tab: 'reviews', label: 'Review center', short: 'Reviews', icon: FileCheck2 },
    { tab: 'sessions', label: 'Doubt sessions', short: 'Sessions', icon: CalendarDays },
    { tab: 'insights', label: 'AI insights', short: 'Insights', icon: Sparkles },
    { tab: 'calendar', label: 'Calendar', short: 'Calendar', icon: CalendarDays },
    { tab: 'reports', label: 'Reports', short: 'Reports', icon: Printer },
  ]
  const location = useLocation()
  const requestedTab = new URLSearchParams(location.search).get('tab') ?? 'overview'
  const activeTab = location.pathname.startsWith('/faculty/projects/') ? 'students' : requestedTab === 'messages' ? 'overview' : requestedTab
  return <aside className="student-sidebar" data-collapsed={collapsed} aria-label="Faculty workspace">
    <button className="sidebar-label" type="button" aria-expanded={!collapsed} onClick={onToggle} title={collapsed ? 'Expand faculty menu' : 'Collapse faculty menu'}>
      <span className="sidebar-label-full">FACULTY</span><span className="sidebar-label-short">FAC</span>
      {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
    </button>
    <nav aria-label="Faculty navigation" className="sidebar-links">
      {items.map(item => <Link key={item.tab} to={`/faculty?tab=${item.tab}`} title={collapsed ? item.label : undefined} className={`sidebar-link${activeTab === item.tab ? ' active' : ''}`} aria-current={activeTab === item.tab ? 'page' : undefined}><item.icon size={17} /><span className="sidebar-full">{item.label}</span><span className="sidebar-short" aria-hidden="true">{item.short}</span></Link>)}
    </nav>
  </aside>
}

export default App
