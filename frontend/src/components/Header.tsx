import { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Users } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import HeaderUserMenu from "./HeaderUserMenu";
import "./Header.css";

const Header = () => {
  const navigate = useNavigate();
  const { user, login, logout, loading: authLoading } = useUser();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // メニュー外をクリックした場合と、Escapeキーを押した場合に閉じる。
  // キーボード操作では外側クリックに相当する手段が無いため、Escapeでも閉じられるようにする
  useEffect(() => {
    if (!menuOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const handleLogout = async () => {
    try {
      setMenuOpen(false);
      await logout();
      navigate("/", { replace: true });
    } catch (error) {
      console.error('[Header] logout error:', error);
    }
  };

  return (
    <header className="main-header shadow-sm">
      <div className="container py-2 d-flex justify-content-between align-items-center">
        <div className="header-left">
          {user && (
            <Link to="/invite/manage" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
              <Users size={16} />
              <span className="d-none d-sm-inline">家族を招待</span>
            </Link>
          )}
        </div>

        <div className="header-center">
          <Link to="/?lp=1" className="text-decoration-none">
            <span className="d-block h4 m-0 fw-bold text-primary">うちストック</span>
          </Link>
        </div>

        <div className="header-right">
          <HeaderUserMenu
            user={user}
            authLoading={authLoading}
            login={login}
            menuOpen={menuOpen}
            setMenuOpen={setMenuOpen}
            menuRef={menuRef}
            onLogout={handleLogout}
          />
        </div>
      </div>
    </header>
  );
};

export default Header;
