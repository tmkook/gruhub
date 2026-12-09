export function PlaceholderPage(props: {
  title: string;
  description?: string;
}) {
  return (
    <div class="card">
      <section class="flex flex-col items-center gap-4 py-16 text-center">
        <div class="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <svg
            class="size-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" />
          </svg>
        </div>
        <div class="max-w-md">
          <h2 class="text-base font-medium">{props.title}建设中</h2>
          <p class="mt-1 text-sm text-muted-foreground">
            {props.description ?? "该模块已纳入规划，页面能力将陆续补齐。"}
          </p>
        </div>
        <span class="badge" data-variant="secondary">
          开发中
        </span>
        <a href="/admin" class="btn" data-variant="outline" data-size="sm">
          返回主页
        </a>
      </section>
    </div>
  );
}
