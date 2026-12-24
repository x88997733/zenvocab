import { Camera, Search, Library, GraduationCap, Flame, ChevronRight, BookOpen } from 'lucide-react';

export default function HomePage({ stats, setPage }) {
  const due = stats.due;
  return (
    <div className="page">
      <section className="hero">
        <div className="hero-main">
          <span className="eyebrow">今天先做這一件</span>
          {due > 0 ? (
            <>
              <h1>複習 {Math.min(due, 10)} 張到期字卡</h1>
              <p>今天共有 {due} 個單字到期，約需 3～5 分鐘。</p>
              <button className="hero-cta" onClick={() => setPage('review')}>
                <GraduationCap />
                開始複習
              </button>
            </>
          ) : (
            <>
              <h1>今天沒有到期字卡</h1>
              <p>查一個新單字，或掃描一頁英文文章加入字卡。</p>
              <button className="hero-cta" onClick={() => setPage('search')}>
                <Search />
                查單字
              </button>
            </>
          )}
        </div>
        <div className="streak">
          <Flame />
          <strong>{stats.streak}</strong>
          <span>連續天數</span>
        </div>
      </section>

      <section className="quick-grid">
        <button className="quick primary" onClick={() => setPage('scan')}>
          <Camera />
          <div>
            <strong>AI 掃描</strong>
            <span>拍照擷取重點單字</span>
          </div>
          <ChevronRight />
        </button>
        <button className="quick" onClick={() => setPage('search')}>
          <Search />
          <div>
            <strong>查單字</strong>
            <span>翻譯、音標與例句</span>
          </div>
          <ChevronRight />
        </button>
        <button className="quick" onClick={() => setPage('books')}>
          <BookOpen />
          <div>
            <strong>繼續閱讀</strong>
            <span>書櫃、劃線與心得</span>
          </div>
          <ChevronRight />
        </button>
        <button className="quick" onClick={() => setPage('library')}>
          <Library />
          <div>
            <strong>單字庫</strong>
            <span>共 {stats.total} 個單字</span>
          </div>
          <ChevronRight />
        </button>
      </section>

      <section className="stat-grid">
        <button onClick={() => setPage('review')}>
          <GraduationCap />
          <strong>{due}</strong>
          <span>今天待複習</span>
        </button>
        <button onClick={() => setPage('library')}>
          <Library />
          <strong>{stats.total}</strong>
          <span>單字總數</span>
        </button>
        <div>
          <Flame />
          <strong>{stats.mastered}</strong>
          <span>熟悉單字</span>
        </div>
      </section>
    </div>
  );
}
