import Image from "next/image";

import { buttonClassName } from "@/components/ui/Button";
import { Link } from "@/i18n/navigation";

export function HomeHero({
  eyebrow,
  title,
  description,
  findTeacher,
  createAccount,
  imageAlt,
}: {
  eyebrow: string;
  title: string;
  description: string;
  findTeacher: string;
  createAccount: string;
  imageAlt: string;
}) {
  return (
    <section className="relative">
      <div className="relative mx-auto grid w-full max-w-6xl items-center gap-10 px-4 pb-16 pt-12 sm:px-6 sm:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:pb-20">
        <div>
          <p className="inline-flex items-center rounded-full border border-accent-soft bg-accent-soft px-3 py-1 text-sm font-semibold text-primary">
            {eyebrow}
          </p>
          <h1 className="mt-5 max-w-xl text-4xl text-ink sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08]">
            {title}
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-ink-muted">
            {description}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/teachers"
              className={buttonClassName({
                size: "lg",
              })}
            >
              {findTeacher}
            </Link>
            <Link
              href="/sign-up"
              className={buttonClassName({
                variant: "secondary",
                size: "lg",
              })}
            >
              {createAccount}
            </Link>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_50px_-32px_rgba(28,25,23,0.45)]">
          <Image
            src="/images/home/hero-conversation.webp"
            alt={imageAlt}
            width={961}
            height={809}
            priority
            quality={85}
            sizes="(max-width: 1024px) 100vw, 540px"
            className="h-auto w-full"
          />
        </div>
      </div>
    </section>
  );
}
