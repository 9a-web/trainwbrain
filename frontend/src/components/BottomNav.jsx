/**
 * BottomNav — нижняя навигация приложения.
 *
 * Тонкая обвязка над <TabBar>: единственная её задача — держать переход
 * внутри SPA и прогревать чанк раздела. Вся визуальная часть живёт в
 * components/ui/TabBar.jsx + TabBar.css.
 *
 * Пункты — настоящие ссылки на маршруты: это даёт middle-click и
 * «открыть в новой вкладке», а обычный левый клик перехватывается в TabBar
 * и превращается в переход роутера (без этого браузер перезагружал документ
 * целиком и приложение «зависало» на время повторного бутстрапа).
 */
import * as React from "react";
import { startTransition } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import TabBar from "@/components/ui/TabBar";

export default function BottomNav() {
  const location = useLocation();
  const navigate = useNavigate();

  const onChange = React.useCallback(
    (_index, item) => {
      if (!item || !item.href) return;
      if (item.variant !== "primary" && item.href === location.pathname) return;
      /* Переход — в transition: монтирование нового экрана идёт тяжёлыми
         задачами и иначе занимает главный поток целиком, из-за чего
         анимация панели замирает и дёргается. */
      startTransition(() => navigate(item.href));
    },
    [navigate, location.pathname],
  );

  return <TabBar onChange={onChange} />;
}
